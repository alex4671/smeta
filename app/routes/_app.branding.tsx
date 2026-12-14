import {
  Alert,
  Badge,
  Button,
  Code,
  Group,
  Image,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { data, Form, Link, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.branding";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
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
      <PageShell>
        <PageGrid>
          <EmptyState
            title="White-label входит в «Бизнес»"
            description="Свой бренд, акцентный цвет и домен доступны на тарифе «Бизнес». На младших тарифах документы и клиентские страницы работают как раньше."
            actions={
              <Button component={Link} to="/billing">
                Посмотреть тарифы
              </Button>
            }
          />
        </PageGrid>
      </PageShell>
    );
  }

  const phase = settings?.domainPhase ?? "none";

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Бренд и домен"
          description="Название, цвет и логотип применяются к публичной странице сметы, порталу, странице бригады и PDF. На тарифе «Бизнес» подпись сервиса не показывается."
        />

        {result?.ok ? (
          <Notification type="success" message={result.ok} resetKey={result} />
        ) : null}
        {result?.error ? (
          <Notification type="error" message={result.error} resetKey={result} />
        ) : null}

        <DataPanel title="Название и цвет" data-testid="brand-settings">
          <Form method="post">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="save-brand" />
              <TextInput
                name="brandName"
                label="Название бренда"
                description="Пусто — используется название из профиля."
                placeholder={profile?.displayName ?? "СтройМастер"}
                defaultValue={settings?.brandName ?? ""}
                maxLength={brandNameMax}
                size="sm"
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
                  size="sm"
                  loading={submitting("save-brand")}
                >
                  Сохранить бренд
                </Button>
              </Group>
            </Stack>
          </Form>
        </DataPanel>

        <DataPanel
          title="Логотип"
          description={
            "PNG или JPEG до " +
            Math.round(LOGO_MAX_BYTES / 1024) +
            " КБ. Тот же логотип печатается в PDF и показывается на клиентских страницах."
          }
        >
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
                  size="sm"
                  loading={submitting("delete-logo")}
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
                  size="sm"
                  loading={submitting("upload-logo")}
                >
                  Загрузить логотип
                </Button>
              </Group>
            </Stack>
          </Form>
        </DataPanel>

        <DataPanel
          title="Контакты, подпись и печать"
          description="Название компании в PDF и на страницах берётся из бренда, а контакты, подпись и печать — из профиля исполнителя."
        >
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
            size="sm"
            w="fit-content"
          >
            Открыть профиль
          </Button>
        </DataPanel>

        <DataPanel
          title="Свой домен"
          description="Подключите домен, которым владеете. Он откроет вашу публичную страницу; ссылки на сметы продолжают работать на этом же домене."
          actions={
            <Badge color={DOMAIN_PHASE_COLOR[phase]} variant="light">
              {DOMAIN_PHASE_LABEL[phase]}
            </Badge>
          }
          data-testid="brand-domain"
        >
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
                  size="sm"
                  style={{ flex: 1, minWidth: 220 }}
                />
                <Button
                  type="submit"
                  size="sm"
                  loading={submitting("save-domain")}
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
                  Добавьте TXT-запись <Code>{instructions.dnsRecordName}</Code>{" "}
                  со значением <Code>{instructions.dnsRecordValue}</Code>.
                </Text>
                <Text size="sm">
                  Или положите файл <Code>{instructions.filePath}</Code> с этим
                  же кодом по адресу <Code>{instructions.fileUrl}</Code>.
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
                      size="sm"
                      loading={submitting("verify-domain-dns")}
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
                      size="sm"
                      loading={submitting("verify-domain-file")}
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
                size="sm"
                loading={submitting("remove-domain")}
              >
                Отключить домен
              </Button>
            </Form>
          ) : null}
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
