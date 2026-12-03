import {
  Alert,
  Badge,
  Button,
  Code,
  Container,
  Group,
  Image,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form, Link, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.branding";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import {
  brandDomainPhase,
  BRAND_NAME_MAX,
  DEFAULT_ACCENT_COLOR,
  parseBrandSettings,
} from "../lib/brand/brand";
import {
  getBrandSettings,
  removeCustomDomain,
  saveBrandSettings,
  setCustomDomain,
  verifyDomainForUser,
} from "../lib/brand/brand-settings.server";
import {
  CUSTOM_DOMAIN_MAX,
  domainVerificationInstructions,
} from "../lib/brand/domain";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { getProfileForUser } from "../lib/profile/profile.server";
import {
  exceedsProfileRequestLimit,
  LOGO_MAX_BYTES,
  validateLogo,
} from "../lib/profile/logo";
import {
  deleteProfileLogo,
  saveProfileLogo,
} from "../lib/profile/profile.server";
import { formatRuDate } from "../lib/utils/dates";
import { submissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Бренд и домен – Смета" },
    {
      name: "description",
      content: "White-label: название, цвет, логотип и свой домен",
    },
  ];
}

const intentSchema = z.enum([
  "save-brand",
  "save-domain",
  "verify-domain-dns",
  "verify-domain-file",
  "remove-domain",
  "upload-logo",
  "delete-logo",
]);

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const [entitlements, settings, profile] = await Promise.all([
    getEntitlements(user.id),
    getBrandSettings(user.id),
    getProfileForUser(user.id),
  ]);

  if (!entitlements.features.whiteLabel) {
    return data(
      {
        allowed: false,
        brandNameMax: BRAND_NAME_MAX,
        domainMax: CUSTOM_DOMAIN_MAX,
        accentDefault: DEFAULT_ACCENT_COLOR,
        settings: null,
        profile: null,
        instructions: null,
      },
      { status: 403 },
    );
  }

  const instructions =
    settings?.customDomain && settings.domainToken
      ? domainVerificationInstructions(
          settings.customDomain,
          settings.domainToken,
        )
      : null;

  return {
    allowed: true,
    brandNameMax: BRAND_NAME_MAX,
    domainMax: CUSTOM_DOMAIN_MAX,
    accentDefault: settings?.accentColor ?? DEFAULT_ACCENT_COLOR,
    settings: {
      brandName: settings?.brandName ?? null,
      accentColor: settings?.accentColor ?? DEFAULT_ACCENT_COLOR,
      customDomain: settings?.customDomain ?? null,
      domainPhase: brandDomainPhase(settings),
      verifiedAtLabel: settings?.domainVerifiedAt
        ? formatRuDate(settings.domainVerifiedAt)
        : null,
    },
    profile: {
      displayName: profile?.displayName ?? null,
      logoDataUrl: profile?.logoDataUrl ?? null,
      phone: profile?.phone ?? null,
      email: profile?.email ?? null,
      address: profile?.address ?? null,
      hasSignature: Boolean(profile?.signatureDataUrl),
      hasStamp: Boolean(profile?.stampDataUrl),
    },
    instructions,
  };
}

async function gate(userId: string): Promise<boolean> {
  const entitlements = await getEntitlements(userId);

  return entitlements.features.whiteLabel;
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);

  if (!(await gate(user.id))) {
    return data(
      {
        error:
          "White-label и свой домен входят в тариф «Бизнес». Оформите его, чтобы настроить бренд.",
      },
      { status: 403 },
    );
  }

  if (exceedsProfileRequestLimit(request)) {
    return data(
      { error: "Файл слишком большой. Логотип не больше 200 КБ." },
      { status: 413 },
    );
  }

  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "save-brand") {
    const parsed = parseBrandSettings(formData);

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    await saveBrandSettings(user.id, parsed.value);

    return data({ ok: "Настройки бренда сохранены." });
  }

  if (intent.data === "save-domain") {
    const raw = formData.get("domain");

    if (typeof raw !== "string") {
      return data({ error: "Укажите домен." }, { status: 400 });
    }

    const saved = await setCustomDomain(user.id, raw);

    if (!saved.ok) return data({ error: saved.error }, { status: 400 });

    return data({
      ok: "Домен сохранён. Подтвердите владение записью TXT или файлом.",
    });
  }

  if (
    intent.data === "verify-domain-dns" ||
    intent.data === "verify-domain-file"
  ) {
    const method = intent.data === "verify-domain-dns" ? "dns" : "file";
    const verified = await verifyDomainForUser(user.id, method);

    if (!verified.ok) return data({ error: verified.error }, { status: 400 });

    return data({ ok: "Домен подтверждён." });
  }

  if (intent.data === "remove-domain") {
    await removeCustomDomain(user.id);

    return data({ ok: "Домен отключён." });
  }

  if (intent.data === "delete-logo") {
    await deleteProfileLogo(user.id);

    return data({ ok: "Логотип удалён." });
  }

  const file = formData.get("logo");

  if (!file || typeof file === "string") {
    return data({ error: "Выберите файл логотипа." }, { status: 400 });
  }

  if (file.size > LOGO_MAX_BYTES) {
    return data({ error: "Логотип не больше 200 КБ." }, { status: 400 });
  }

  const validated = validateLogo(new Uint8Array(await file.arrayBuffer()));

  if (!validated.ok) return data({ error: validated.error }, { status: 400 });

  await saveProfileLogo(user.id, validated.dataUrl);

  return data({ ok: "Логотип сохранён." });
}

type ActionData = { ok?: string; error?: string };

const DOMAIN_PHASE_LABEL = {
  none: "Домен не подключён",
  pending: "Ожидает подтверждения",
  verified: "Домен подтверждён",
} as const;

const DOMAIN_PHASE_COLOR = {
  none: "gray",
  pending: "yellow",
  verified: "green",
} as const;

export default function BrandingSettings({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const {
    allowed,
    settings,
    profile,
    instructions,
    accentDefault,
    brandNameMax,
    domainMax,
  } = loaderData;
  const result = actionData as ActionData | undefined;
  const navigation = useNavigation();
  const submitting = (intent: string) =>
    submissionPhase(navigation, { path: "/branding", intent }).phase ===
    "submitting";

  if (!allowed) {
    return (
      <Container size="sm" py={{ base: "xl", sm: 80 }}>
        <Paper withBorder p="xl" radius="md">
          <Stack gap="md">
            <Title order={1} size="h3">
              White-label входит в «Бизнес»
            </Title>
            <Text>
              Свой бренд, акцентный цвет и домен доступны на тарифе «Бизнес». На
              младших тарифах документы и клиентские страницы работают как
              раньше.
            </Text>
            <Button component={Link} to="/billing" w="fit-content">
              Посмотреть тарифы
            </Button>
          </Stack>
        </Paper>
      </Container>
    );
  }

  const phase = settings?.domainPhase ?? "none";

  return (
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Stack gap={2}>
          <Title order={1} size="h3">
            Бренд и домен
          </Title>
          <Text c="dimmed" size="sm">
            Название, цвет и логотип применяются к публичной странице сметы,
            порталу, странице бригады и PDF. На тарифе «Бизнес» подпись сервиса
            не показывается.
          </Text>
        </Stack>

        {result?.ok ? (
          <Notification type="success" message={result.ok} resetKey={result} />
        ) : null}
        {result?.error ? (
          <Notification type="error" message={result.error} resetKey={result} />
        ) : null}

        <Paper withBorder p="md" radius="md" data-testid="brand-settings">
          <Form method="post">
            <Stack gap="md">
              <input type="hidden" name="intent" value="save-brand" />
              <Title order={2} size="h5">
                Название и цвет
              </Title>
              <TextInput
                name="brandName"
                label="Название бренда"
                description="Пусто — используется название из профиля."
                placeholder={profile?.displayName ?? "СтройМастер"}
                defaultValue={settings?.brandName ?? ""}
                maxLength={brandNameMax}
              />
              <Group align="flex-end" gap="md" wrap="wrap">
                <div>
                  <Text
                    component="label"
                    htmlFor="accent-color"
                    size="sm"
                    fw={500}
                  >
                    Акцентный цвет
                  </Text>
                  <input
                    id="accent-color"
                    type="color"
                    name="accentColor"
                    defaultValue={accentDefault}
                    aria-label="Акцентный цвет"
                    style={{
                      display: "block",
                      width: 72,
                      height: 44,
                      marginTop: 4,
                      padding: 2,
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: 6,
                      background: "transparent",
                    }}
                  />
                </div>
                <Text size="sm" c="dimmed" style={{ flex: 1, minWidth: 200 }}>
                  Используется в заголовках страницы и PDF. Проверяется формат
                  HEX.
                </Text>
              </Group>
              <Group justify="flex-end">
                <Button
                  type="submit"
                  loading={submitting("save-brand")}
                  style={{ minHeight: 44 }}
                >
                  Сохранить бренд
                </Button>
              </Group>
            </Stack>
          </Form>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h5">
                Логотип
              </Title>
              <Text size="sm" c="dimmed">
                PNG или JPEG до {Math.round(LOGO_MAX_BYTES / 1024)} КБ. Тот же
                логотип печатается в PDF и показывается на клиентских страницах.
              </Text>
            </Stack>
            {profile?.logoDataUrl ? (
              <Group gap="md" align="flex-start" wrap="wrap">
                <Image
                  src={profile.logoDataUrl}
                  alt="Текущий логотип бренда"
                  h={80}
                  w="auto"
                  fit="contain"
                />
                <Form method="post">
                  <input type="hidden" name="intent" value="delete-logo" />
                  <Button
                    type="submit"
                    variant="light"
                    color="red"
                    loading={submitting("delete-logo")}
                    style={{ minHeight: 44 }}
                  >
                    Удалить логотип
                  </Button>
                </Form>
              </Group>
            ) : (
              <Text size="sm" c="dimmed">
                Логотип пока не загружен.
              </Text>
            )}
            <Form method="post" encType="multipart/form-data">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="upload-logo" />
                <Text
                  component="label"
                  htmlFor="brand-logo-file"
                  size="sm"
                  fw={500}
                >
                  Новый файл
                </Text>
                <input
                  id="brand-logo-file"
                  type="file"
                  name="logo"
                  accept="image/png,image/jpeg"
                  required
                />
                <Group justify="flex-end">
                  <Button
                    type="submit"
                    variant="default"
                    loading={submitting("upload-logo")}
                    style={{ minHeight: 44 }}
                  >
                    Загрузить логотип
                  </Button>
                </Group>
              </Stack>
            </Form>
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            <Title order={2} size="h5">
              Контакты, подпись и печать
            </Title>
            <Text size="sm" c="dimmed">
              Название компании в PDF и на страницах берётся из бренда, а
              контакты, подпись и печать — из профиля исполнителя.
            </Text>
            <Text size="sm">
              {profile?.phone ?? "Телефон не заполнен"} ·{" "}
              {profile?.email ?? "Почта не заполнена"}
            </Text>
            <Text size="sm" c="dimmed">
              Подпись: {profile?.hasSignature ? "загружена" : "нет"} · Печать:{" "}
              {profile?.hasStamp ? "загружена" : "нет"}
            </Text>
            <Button
              component={Link}
              to="/profile"
              variant="default"
              w="fit-content"
              style={{ minHeight: 44 }}
            >
              Открыть профиль
            </Button>
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md" data-testid="brand-domain">
          <Stack gap="md">
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <Title order={2} size="h5">
                Свой домен
              </Title>
              <Badge color={DOMAIN_PHASE_COLOR[phase]} variant="light">
                {DOMAIN_PHASE_LABEL[phase]}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              Подключите домен, которым владеете. Он откроет вашу публичную
              страницу; ссылки на сметы продолжают работать на этом же домене.
            </Text>

            <Form method="post">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="save-domain" />
                <Group align="flex-end" gap="sm" wrap="wrap">
                  <TextInput
                    name="domain"
                    label="Домен"
                    placeholder="master.ru"
                    defaultValue={settings?.customDomain ?? ""}
                    maxLength={domainMax}
                    style={{ flex: 1, minWidth: 220 }}
                  />
                  <Button
                    type="submit"
                    loading={submitting("save-domain")}
                    style={{ minHeight: 44 }}
                  >
                    Сохранить домен
                  </Button>
                </Group>
              </Stack>
            </Form>

            {instructions && phase !== "verified" ? (
              <Alert color="blue" title="Как подтвердить владение">
                <Stack gap="sm">
                  <Text size="sm">
                    Добавьте TXT-запись{" "}
                    <Code>{instructions.dnsRecordName}</Code> со значением{" "}
                    <Code>{instructions.dnsRecordValue}</Code>.
                  </Text>
                  <Text size="sm">
                    Или положите файл <Code>{instructions.filePath}</Code> с
                    этим же кодом по адресу <Code>{instructions.fileUrl}</Code>.
                  </Text>
                  <Text size="xs" c="dimmed">
                    Проверка выполняется по запросу. Автоматического обновления
                    DNS нет: после изменения записи нажмите кнопку ещё раз.
                  </Text>
                  <Group gap="sm" wrap="wrap">
                    <Form method="post">
                      <input
                        type="hidden"
                        name="intent"
                        value="verify-domain-dns"
                      />
                      <Button
                        type="submit"
                        variant="light"
                        loading={submitting("verify-domain-dns")}
                        style={{ minHeight: 44 }}
                      >
                        Проверить DNS
                      </Button>
                    </Form>
                    <Form method="post">
                      <input
                        type="hidden"
                        name="intent"
                        value="verify-domain-file"
                      />
                      <Button
                        type="submit"
                        variant="light"
                        loading={submitting("verify-domain-file")}
                        style={{ minHeight: 44 }}
                      >
                        Проверить файл
                      </Button>
                    </Form>
                  </Group>
                </Stack>
              </Alert>
            ) : null}

            {phase === "verified" ? (
              <Alert color="green" title="Домен подтверждён">
                <Text size="sm">
                  {settings?.customDomain} открывает публичную страницу бригады.
                  Домен работает и с приставкой www.
                  {settings?.verifiedAtLabel
                    ? " Подтверждён " + settings.verifiedAtLabel + "."
                    : ""}
                </Text>
              </Alert>
            ) : null}

            {settings?.customDomain ? (
              <Form method="post">
                <input type="hidden" name="intent" value="remove-domain" />
                <Button
                  type="submit"
                  variant="subtle"
                  color="red"
                  loading={submitting("remove-domain")}
                  style={{ minHeight: 44 }}
                >
                  Отключить домен
                </Button>
              </Form>
            ) : null}
          </Stack>
        </Paper>
      </Stack>
    </Container>
  );
}
