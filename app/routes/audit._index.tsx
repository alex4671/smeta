import {
  Alert,
  Anchor,
  Badge,
  Button,
  Container,
  Divider,
  FileInput,
  Group,
  List,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import { useState } from "react";
import { data, Form, Link, redirect } from "react-router";

import type { Route } from "./+types/audit._index";
import { ensureAuditScheduler } from "../lib/ai/audit-scheduler.server";
import { MarketingShell } from "../components/marketing/MarketingShell";
import classes from "../components/marketing/MarketingPage.module.css";
import { Notification } from "../components/Notification";
import { AUDIT_FILE_HELP, AUDIT_MAX_BYTES } from "../lib/ai/audit-file";
import { parseAuditUpload } from "../lib/ai/audit-file.server";
import {
  buildAuditInputFromEstimate,
  createEstimateAudit,
} from "../lib/ai/audit.server";
import { parseAuditText } from "../lib/ai/audit";
import { audit } from "../lib/auth/audit.server";
import {
  consumeAuditRateLimit,
  rateLimitMessage,
} from "../lib/auth/rate-limit.server";
import { optionalSession } from "../lib/auth/session.server";
import { DEFAULT_ESTIMATE_LIST_QUERY } from "../lib/estimates/list-query";
import { listEstimatePage } from "../lib/estimates/estimates.server";
import { getProfileForUser } from "../lib/profile/profile.server";
import { findRegion, REGIONS } from "../lib/price-index/regions";
import { isSameOriginRequest } from "../lib/security/same-origin.server";
import { canonicalUrl } from "../lib/seo/origin.server";

export function meta({ loaderData }: Route.MetaArgs) {
  const url = loaderData?.canonicalUrl;

  return [
    { title: "Проверить смету – Смета" },
    {
      name: "description",
      content:
        "Бесплатная проверка сметы: дубли, арифметика, пропуски и цены выше вашего прайса или региона.",
    },
    { name: "robots", content: "index, follow" },
    ...(url ? [{ tagName: "link", rel: "canonical", href: url }] : []),
  ];
}

export function loader({ request }: Route.LoaderArgs) {
  return auditLoader(request);
}

async function auditLoader(request: Request) {
  // The lead magnet may be the only public page a visitor opens. Start the
  // retention clock here too; the latch makes every later call a no-op.
  ensureAuditScheduler();
  const session = await optionalSession(request);
  const regionOptions = REGIONS.map((region) => ({
    value: region.code,
    label: region.name,
  }));

  if (!session) {
    return {
      signedIn: false as const,
      defaultRegion: "",
      regionOptions,
      ownEstimates: [] as Array<{ id: string; label: string }>,
      canonicalUrl: canonicalUrl(request, "/audit"),
    };
  }

  const [profile, page] = await Promise.all([
    getProfileForUser(session.user.id),
    listEstimatePage(session.user.id, DEFAULT_ESTIMATE_LIST_QUERY),
  ]);

  return {
    signedIn: true as const,
    defaultRegion: findRegion(profile?.region)?.code ?? "",
    regionOptions,
    ownEstimates: page.items.map((entry) => ({
      id: entry.id,
      label: entry.title + (entry.number ? " · " + entry.number : ""),
    })),
    canonicalUrl: canonicalUrl(request, "/audit"),
  };
}

export type AuditCreateData = {
  error: string;
  lineErrors?: Array<{ rowNumber: number; message: string }>;
  title?: string;
  text?: string;
};

const TEXT_PLACEHOLDER = `Шпаклёвка стен; м²; 60; 350; 21000
Покраска стен; м²; 60; 250; 15000
Укладка плитки; м²; 12; 1800; 21600
Итого: 57600`;

function formText(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

export async function action({ request }: Route.ActionArgs) {
  if (!isSameOriginRequest(request)) {
    return data<AuditCreateData>(
      { error: "Запрос с другого сайта отклонён." },
      { status: 403 },
    );
  }

  const limit = consumeAuditRateLimit("create", request);

  if (!limit.allowed) {
    return data<AuditCreateData>(
      { error: rateLimitMessage(limit) },
      { status: 429 },
    );
  }

  const formData = await request.formData();
  const intent = formText(formData, "intent");
  const title = formText(formData, "title").slice(0, 200);
  const regionCode = findRegion(formText(formData, "region"))?.code ?? null;
  const session = await optionalSession(request);

  let input: Awaited<ReturnType<typeof parseAuditUpload>> | null = null;
  let failure: string | null = null;
  let lineErrors: Array<{ rowNumber: number; message: string }> | undefined;

  if (intent === "text") {
    const text = formText(formData, "text");

    if (text.length === 0) {
      return data<AuditCreateData>(
        { error: "Вставьте строки сметы.", title, text },
        { status: 400 },
      );
    }

    const parsed = parseAuditText(text, { title });

    if (!parsed.ok) {
      return data<AuditCreateData>(
        { error: parsed.error, lineErrors: parsed.lineErrors, title, text },
        { status: 400 },
      );
    }

    input = { ok: true, input: parsed.input };
  } else if (intent === "file") {
    const file = formData.get("file");

    if (!(file instanceof File) || file.size === 0) {
      return data<AuditCreateData>(
        { error: "Выберите файл CSV или .xlsx.", title },
        { status: 400 },
      );
    }

    if (file.size > AUDIT_MAX_BYTES) {
      return data<AuditCreateData>(
        { error: "Файл больше 5 МБ.", title },
        { status: 400 },
      );
    }

    input = await parseAuditUpload({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      title,
    });
  } else if (intent === "own") {
    if (!session) {
      return data<AuditCreateData>(
        { error: "Войдите, чтобы проверить сохранённую смету." },
        { status: 401 },
      );
    }

    const estimateId = formText(formData, "estimateId");
    const ownInput = estimateId
      ? await buildAuditInputFromEstimate(session.user.id, estimateId)
      : null;

    if (!ownInput) {
      return data<AuditCreateData>(
        { error: "Смета не найдена или в ней нет видимых строк." },
        { status: 404 },
      );
    }

    input = { ok: true, input: ownInput };
  } else {
    return data<AuditCreateData>(
      { error: "Неизвестное действие." },
      { status: 400 },
    );
  }

  if (!input) {
    return data<AuditCreateData>(
      { error: "Не удалось разобрать смету." },
      { status: 400 },
    );
  }

  if (!input.ok) {
    failure = input.error;
    lineErrors = input.lineErrors;
    return data<AuditCreateData>(
      { error: failure, lineErrors, title },
      { status: 400 },
    );
  }

  const created = await createEstimateAudit({
    userId: session?.user.id ?? null,
    input: input.input,
    regionCode,
  });

  audit("audit.created", {
    userId: session?.user.id ?? null,
    source: input.input.source,
    lines: input.input.lines.length,
    hasRegion: regionCode !== null,
  });

  throw redirect("/audit/" + created.token);
}

function RegionSelect({
  regionOptions,
  defaultRegion,
}: {
  regionOptions: Array<{ value: string; label: string }>;
  defaultRegion: string;
}) {
  return (
    <NativeSelect
      label="Регион для ориентира"
      name="region"
      description="Необязательно. Без региона сравнение с рынком не показывается."
      defaultValue={defaultRegion}
      data={[
        { value: "", label: "Не сравнивать с регионом" },
        ...regionOptions,
      ]}
      styles={{ input: { minHeight: 44 } }}
    />
  );
}

export default function AuditLanding({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const [fileError, setFileError] = useState<string | null>(null);
  return (
    <MarketingShell>
      <Container size="md" py={{ base: "xl", sm: 64 }}>
        <Stack gap="lg">
          <header className={classes.head}>
            <div className={classes.eyebrow}>Бесплатная проверка</div>
            <Title order={1} className={classes.title}>
              Проверить смету
            </Title>
            <p className={classes.lead}>
              Загрузите чужую или свою смету — получите бесплатную сводку:
              дубли, арифметику, пропуски и вопросы подрядчику.
            </p>
            <div className={classes.actions}>
              <Button
                component={Link}
                to="/"
                variant="default"
                leftSection={<IconArrowLeft size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                На главную
              </Button>
            </div>
          </header>

          <Alert
            color="blue"
            title="Как это работает"
            data-testid="audit-intro"
          >
            Арифметику и дубли проверим сразу. После входа добавим сравнение с
            вашим прайсом и региональным индексом цен — это не отправляет
            документ заказчику и не придумывает цены: ориентиры помечены как
            предположения. Бесплатная сводка доступна без регистрации, полный
            отчёт — на платных тарифах.
          </Alert>

          {actionData?.error ? (
            <Notification
              type="error"
              message={actionData.error}
              resetKey={actionData}
            />
          ) : null}

          {actionData?.lineErrors && actionData.lineErrors.length > 0 ? (
            <Paper withBorder p="md" radius="md">
              <Stack gap="xs">
                <Text fw={600}>Строки с ошибками</Text>
                <List size="sm" spacing={4}>
                  {actionData.lineErrors.slice(0, 10).map((error) => (
                    <List.Item key={error.rowNumber + error.message}>
                      Строка {error.rowNumber}: {error.message}
                    </List.Item>
                  ))}
                </List>
              </Stack>
            </Paper>
          ) : null}

          <Paper withBorder p="md" radius="md">
            <Form method="post">
              <input type="hidden" name="intent" value="text" />
              <Stack gap="md">
                <Stack gap={2}>
                  <Title order={2} size="h5">
                    Вставить строки
                  </Title>
                  <Text size="sm" c="dimmed">
                    Одна строка — одна позиция: название; единица; количество;
                    цена. Пятое поле — сумма строки, шестое — раздел. Строка
                    «Итого: 57 600» задаёт заявленный итог.
                  </Text>
                </Stack>
                <TextInput
                  label="Название проверки"
                  name="title"
                  placeholder="Например: смета на санузел"
                  defaultValue={actionData?.title ?? ""}
                  maxLength={200}
                  data-testid="audit-title"
                />
                <RegionSelect
                  regionOptions={loaderData.regionOptions}
                  defaultRegion={loaderData.defaultRegion}
                />
                <Textarea
                  label="Строки сметы"
                  name="text"
                  placeholder={TEXT_PLACEHOLDER}
                  defaultValue={actionData?.text ?? ""}
                  minRows={8}
                  autosize
                  required
                  data-testid="audit-text"
                />
                <Button
                  type="submit"
                  leftSection={<IconSearch size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                  w={{ base: "100%", sm: "auto" }}
                  data-testid="audit-text-submit"
                >
                  Проверить бесплатно
                </Button>
              </Stack>
            </Form>
          </Paper>

          <Paper withBorder p="md" radius="md">
            <Form
              method="post"
              encType="multipart/form-data"
              onSubmit={(event) => {
                const file = new FormData(event.currentTarget).get("file");

                if (file instanceof File && file.size > AUDIT_MAX_BYTES) {
                  event.preventDefault();
                  setFileError(
                    "Файл больше 5 МБ. Уменьшите файл и попробуйте снова — введённые поля останутся на месте.",
                  );
                } else {
                  setFileError(null);
                }
              }}
            >
              <input type="hidden" name="intent" value="file" />
              <Stack gap="md">
                <Stack gap={2}>
                  <Title order={2} size="h5">
                    Загрузить файл
                  </Title>
                  <Text size="sm" c="dimmed">
                    {AUDIT_FILE_HELP}
                  </Text>
                </Stack>
                <TextInput
                  label="Название проверки"
                  name="title"
                  placeholder="Например: смета подрядчика"
                  maxLength={200}
                />
                <RegionSelect
                  regionOptions={loaderData.regionOptions}
                  defaultRegion={loaderData.defaultRegion}
                />
                {fileError ? (
                  <Notification
                    type="error"
                    message={fileError}
                    resetKey={fileError}
                  />
                ) : null}
                <FileInput
                  label="Файл сметы"
                  name="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  description={`CSV или .xlsx, до ${Math.round(AUDIT_MAX_BYTES / (1024 * 1024))} МБ. PDF и фото пока не распознаются.`}
                  placeholder="Выберите файл"
                  required
                  styles={{ input: { minHeight: 44 } }}
                  data-testid="audit-file"
                />
                <Button
                  type="submit"
                  variant="default"
                  leftSection={<IconSearch size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                  w={{ base: "100%", sm: "auto" }}
                  data-testid="audit-file-submit"
                >
                  Проверить файл
                </Button>
              </Stack>
            </Form>
          </Paper>

          {loaderData.signedIn && loaderData.ownEstimates.length > 0 ? (
            <Paper withBorder p="md" radius="md">
              <Form method="post">
                <input type="hidden" name="intent" value="own" />
                <Stack gap="md">
                  <Stack gap={2}>
                    <Group gap="sm" wrap="wrap">
                      <Title order={2} size="h5">
                        Проверить свою смету
                      </Title>
                      <Badge variant="light">без загрузки</Badge>
                    </Group>
                    <Text size="sm" c="dimmed">
                      Возьмём строки из сохранённой сметы. Скрытые строки и
                      другие варианты бюджета не проверяются: их нет в документе
                      заказчика.
                    </Text>
                  </Stack>
                  <NativeSelect
                    label="Смета"
                    name="estimateId"
                    data={loaderData.ownEstimates.map((estimate) => ({
                      value: estimate.id,
                      label: estimate.label,
                    }))}
                    styles={{ input: { minHeight: 44 } }}
                  />
                  <RegionSelect
                    regionOptions={loaderData.regionOptions}
                    defaultRegion={loaderData.defaultRegion}
                  />
                  <Button
                    type="submit"
                    style={{ minHeight: 44 }}
                    w={{ base: "100%", sm: "auto" }}
                  >
                    Проверить сохранённую смету
                  </Button>
                </Stack>
              </Form>
            </Paper>
          ) : null}

          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                Что проверяем
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <Stack gap={4}>
                  <Text fw={600} size="sm">
                    Факты
                  </Text>
                  <Text size="sm" c="dimmed">
                    Арифметика строк и итога, повторяющиеся позиции, нулевые
                    количества. Это можно проверить по самому документу.
                  </Text>
                </Stack>
                <Stack gap={4}>
                  <Text fw={600} size="sm">
                    Предположения
                  </Text>
                  <Text size="sm" c="dimmed">
                    Цена выше вашего прайса или регионального ориентира,
                    возможные пропуски. Это повод уточнить, а не приговор.
                  </Text>
                </Stack>
              </SimpleGrid>
              <Divider />
              <Text size="sm" c="dimmed">
                Документ хранится 30 дней и не отправляется заказчику. В модель
                уходят только названия работ, единицы и количества — без
                клиента, телефона, адреса и цен.
              </Text>
            </Stack>
          </Paper>

          <Anchor component={Link} to="/" size="sm">
            Вернуться на главную
          </Anchor>
        </Stack>
      </Container>
    </MarketingShell>
  );
}
