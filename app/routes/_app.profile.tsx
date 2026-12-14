import {
  Button,
  Group,
  Image,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import IconUser from "@tabler/icons-react/icons/IconUser";
import { data, Form, Link, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.profile";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { parseProfileInput } from "../lib/profile/inputs";
import { REGIONS } from "../lib/price-index/regions";
import {
  exceedsProfileRequestLimit,
  LOGO_MAX_BYTES,
  validateLogo,
  validateSignature,
  validateStamp,
} from "../lib/profile/logo";
import {
  deleteProfileLogo,
  deleteProfileSignature,
  deleteProfileStamp,
  getProfileForUser,
  saveProfile,
  saveProfileLogo,
  saveProfileSignature,
  saveProfileStamp,
} from "../lib/profile/profile.server";
import { REQUISITE_FIELDS, TERM_FIELDS } from "../lib/estimates/terms";
import { submissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Профиль исполнителя – Смета" },
    {
      name: "description",
      content: "Название, контакты и логотип для PDF сметы",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const [profile, entitlements] = await Promise.all([
    getProfileForUser(user.id),
    getEntitlements(user.id),
  ]);

  return {
    profile,
    regions: REGIONS,
    pro: entitlements.features.contractorLogo,
    whiteLabel: entitlements.features.whiteLabel,
    logoMaxKb: Math.round(LOGO_MAX_BYTES / 1024),
  };
}

const intentSchema = z.enum([
  "save-profile",
  "upload-logo",
  "delete-logo",
  "upload-signature",
  "delete-signature",
  "upload-stamp",
  "delete-stamp",
]);

function uploadedFile(value: FormDataEntryValue | null): File | null {
  if (value === null || typeof value === "string") return null;

  return value;
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);

  // formData() buffers the whole body. Refuse an oversized multipart request
  // before that, while keeping the 200 KB byte check below as the real limit.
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

  if (intent.data === "save-profile") {
    const parsed = parseProfileInput(formData);

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    await saveProfile(user.id, parsed.value);

    return data({ ok: "Профиль сохранён." });
  }

  if (intent.data === "delete-logo") {
    await deleteProfileLogo(user.id);

    return data({ ok: "Логотип удалён." });
  }

  if (intent.data === "delete-signature") {
    await deleteProfileSignature(user.id);

    return data({ ok: "Подпись удалена." });
  }

  if (intent.data === "delete-stamp") {
    await deleteProfileStamp(user.id);

    return data({ ok: "Печать удалена." });
  }

  const image =
    intent.data === "upload-logo"
      ? {
          field: "logo",
          label: "Логотип",
          empty: "Выберите файл логотипа.",
          success: "Логотип сохранён.",
          validate: validateLogo,
          save: saveProfileLogo,
        }
      : intent.data === "upload-signature"
        ? {
            field: "signature",
            label: "Подпись",
            empty: "Выберите файл подписи.",
            success: "Подпись сохранена.",
            validate: validateSignature,
            save: saveProfileSignature,
          }
        : {
            field: "stamp",
            label: "Печать",
            empty: "Выберите файл печати.",
            success: "Печать сохранена.",
            validate: validateStamp,
            save: saveProfileStamp,
          };
  const file = uploadedFile(formData.get(image.field));

  if (!file) {
    return data({ error: image.empty }, { status: 400 });
  }

  // Refuse an oversized upload before reading it into memory; the byte-level
  // check below remains the one that decides.
  if (file.size > LOGO_MAX_BYTES) {
    return data({ error: `${image.label} не больше 200 КБ.` }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const validated = image.validate(bytes);

  if (!validated.ok) {
    return data({ error: validated.error }, { status: 400 });
  }

  await image.save(user.id, validated.dataUrl);

  return data({ ok: image.success });
}

export default function Profile({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { profile, regions, pro, whiteLabel, logoMaxKb } = loaderData;
  const navigation = useNavigation();
  const submitting = (intent: string) =>
    submissionPhase(navigation, { path: "/profile", intent }).phase ===
    "submitting";

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Профиль исполнителя"
          description="Эти данные попадут в PDF: название, контакты и логотип."
        />

        <DataPanel
          title="Бренд и домен"
          description={
            whiteLabel
              ? "White-label: своё название, цвет, логотип и домен для клиентских страниц и PDF."
              : "White-label и свой домен доступны на тарифе «Бизнес»."
          }
          actions={
            <Button component={Link} to="/branding" variant="default" size="sm">
              Настроить бренд
            </Button>
          }
        >
          {null}
        </DataPanel>

        {!profile ? (
          <EmptyState
            icon={<IconUser size={22} stroke={1.75} />}
            title="Профиль пока не заполнен"
            description="Укажите название и телефон — они появятся в PDF и на публичной странице для заказчика."
          />
        ) : null}

        {actionData && "ok" in actionData ? (
          <Notification
            type="success"
            message={actionData.ok}
            resetKey={actionData}
          />
        ) : null}

        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <Form method="post">
          <input type="hidden" name="intent" value="save-profile" />
          <Stack gap="lg">
            <DataPanel title="Контакты">
              <Stack gap="sm">
                <TextInput
                  size="sm"
                  name="displayName"
                  label="Название исполнителя"
                  placeholder="Бригада Ивана"
                  defaultValue={profile?.displayName ?? ""}
                  maxLength={200}
                  required
                />
                <TextInput
                  size="sm"
                  name="phone"
                  label="Телефон"
                  placeholder="+7 900 000-00-00"
                  defaultValue={profile?.phone ?? ""}
                  maxLength={40}
                />
                <TextInput
                  size="sm"
                  name="email"
                  label="Электронная почта"
                  placeholder="master@example.com"
                  defaultValue={profile?.email ?? ""}
                  maxLength={200}
                />
                <Textarea
                  size="sm"
                  name="address"
                  label="Адрес"
                  placeholder="Город, улица, дом"
                  defaultValue={profile?.address ?? ""}
                  maxLength={300}
                  autosize
                  minRows={2}
                />
                <Select
                  size="sm"
                  name="region"
                  label="Регион"
                  description="Нужен для участия в публичном индексе цен. Без региона ваши цены не агрегируются."
                  placeholder="Не участвовать в индексе"
                  data={regions.map((region) => ({
                    value: region.code,
                    label: region.name,
                  }))}
                  defaultValue={profile?.region ?? null}
                  searchable
                  clearable
                  nothingFoundMessage="Регион не найден"
                />
              </Stack>
            </DataPanel>

            <DataPanel
              title="Реквизиты"
              description="ИНН, ОГРН и банковские реквизиты попадут на страницу условий PDF. Пустые поля не печатаются."
            >
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                {REQUISITE_FIELDS.map((field) => (
                  <TextInput
                    key={field.field}
                    size="sm"
                    name={field.field}
                    label={field.label}
                    placeholder={field.placeholder}
                    defaultValue={profile?.[field.field] ?? ""}
                    maxLength={field.max}
                  />
                ))}
              </SimpleGrid>
            </DataPanel>

            <DataPanel
              title="Условия"
              description="Эти формулировки войдут во вторую страницу PDF. В смете их можно переопределить."
            >
              <Stack gap="sm">
                {TERM_FIELDS.map((field) => (
                  <Textarea
                    key={field.field}
                    size="sm"
                    name={field.field}
                    label={field.label}
                    placeholder={field.placeholder}
                    defaultValue={profile?.[field.field] ?? ""}
                    maxLength={field.max}
                    autosize
                    minRows={2}
                  />
                ))}
                <Group justify="flex-end">
                  <Button
                    type="submit"
                    size="sm"
                    loading={submitting("save-profile")}
                  >
                    Сохранить профиль
                  </Button>
                </Group>
              </Stack>
            </DataPanel>
          </Stack>
        </Form>

        <DataPanel
          title="Логотип"
          description={
            "PNG или JPEG до " +
            logoMaxKb +
            " КБ. Логотип хранится в базе и появляется в PDF и на публичной странице" +
            (pro ? "." : " на платном тарифе.")
          }
        >
          <Stack gap="md">
            {profile?.logoDataUrl ? (
              <Group gap="md" align="flex-start" wrap="wrap">
                <Image
                  src={profile.logoDataUrl}
                  alt="Текущий логотип"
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
                <Text component="label" htmlFor="logo-file" size="sm" fw={500}>
                  Новый файл
                </Text>
                <input
                  id="logo-file"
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
          </Stack>
        </DataPanel>

        <DataPanel
          title="Подпись и печать"
          description={
            "PNG или JPEG до " +
            logoMaxKb +
            " КБ. Картинки появятся на последней странице PDF рядом с реквизитами."
          }
        >
          <Stack gap="lg">
            <Stack gap="sm">
              <Text fw={500}>Подпись</Text>
              {profile?.signatureDataUrl ? (
                <Group gap="md" align="flex-start" wrap="wrap">
                  <Image
                    src={profile.signatureDataUrl}
                    alt="Текущая подпись"
                    h={64}
                    w="auto"
                    fit="contain"
                  />
                  <Form method="post">
                    <input
                      type="hidden"
                      name="intent"
                      value="delete-signature"
                    />
                    <Button
                      type="submit"
                      variant="light"
                      color="red"
                      size="sm"
                      loading={submitting("delete-signature")}
                    >
                      Удалить подпись
                    </Button>
                  </Form>
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  Подпись пока не загружена.
                </Text>
              )}
              <Form method="post" encType="multipart/form-data">
                <Stack gap="sm">
                  <input type="hidden" name="intent" value="upload-signature" />
                  <Text
                    component="label"
                    htmlFor="signature-file"
                    size="sm"
                    fw={500}
                  >
                    Новый файл подписи
                  </Text>
                  <input
                    id="signature-file"
                    type="file"
                    name="signature"
                    accept="image/png,image/jpeg"
                    required
                  />
                  <Group justify="flex-end">
                    <Button
                      type="submit"
                      variant="default"
                      size="sm"
                      loading={submitting("upload-signature")}
                    >
                      Загрузить подпись
                    </Button>
                  </Group>
                </Stack>
              </Form>
            </Stack>

            <Stack gap="sm">
              <Text fw={500}>Печать</Text>
              {profile?.stampDataUrl ? (
                <Group gap="md" align="flex-start" wrap="wrap">
                  <Image
                    src={profile.stampDataUrl}
                    alt="Текущая печать"
                    h={64}
                    w="auto"
                    fit="contain"
                  />
                  <Form method="post">
                    <input type="hidden" name="intent" value="delete-stamp" />
                    <Button
                      type="submit"
                      variant="light"
                      color="red"
                      size="sm"
                      loading={submitting("delete-stamp")}
                    >
                      Удалить печать
                    </Button>
                  </Form>
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  Печать пока не загружена.
                </Text>
              )}
              <Form method="post" encType="multipart/form-data">
                <Stack gap="sm">
                  <input type="hidden" name="intent" value="upload-stamp" />
                  <Text
                    component="label"
                    htmlFor="stamp-file"
                    size="sm"
                    fw={500}
                  >
                    Новый файл печати
                  </Text>
                  <input
                    id="stamp-file"
                    type="file"
                    name="stamp"
                    accept="image/png,image/jpeg"
                    required
                  />
                  <Group justify="flex-end">
                    <Button
                      type="submit"
                      variant="default"
                      size="sm"
                      loading={submitting("upload-stamp")}
                    >
                      Загрузить печать
                    </Button>
                  </Group>
                </Stack>
              </Form>
            </Stack>
          </Stack>
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
