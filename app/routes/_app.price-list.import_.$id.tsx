import {
  Badge,
  Button,
  Container,
  Group,
  NativeSelect,
  Paper,
  Radio,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { data, Form, Link, redirect, useRevalidator } from "react-router";

import type { Route } from "./+types/_app.price-list.import_.$id";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import {
  IMPORT_FIELD_LABELS,
  IMPORT_TARGET_FIELDS,
  type ColumnMapping,
  type ImportTargetField,
} from "../lib/price-list/import-sheet";
import {
  cancelPriceImportJob,
  confirmPriceImportJob,
  getPriceImportJob,
  savePriceImportMapping,
} from "../lib/price-list/import.server";
import {
  priceImportStateLabel,
  priceImportStatusLabel,
} from "../lib/price-list/import-view";
import {
  isPriceItemKind,
  priceItemKindLabel,
} from "../lib/price-list/price-items";
import { formatRub } from "../lib/utils/money";

const STATE_COLORS: Record<string, string> = {
  pending: "gray",
  processing: "blue",
  ready: "teal",
  writing: "blue",
  completed: "green",
  failed: "red",
};

const STATUS_COLORS: Record<string, string> = {
  ok: "green",
  duplicate: "yellow",
  error: "red",
};

function notFound(): never {
  throw new Response("Импорт не найден", {
    status: 404,
    statusText: "Not Found",
  });
}

function moneyLabel(value: number | null): string {
  return value === null ? "—" : formatRub(value);
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: (loaderData?.job.fileName ?? "Импорт") + " – Смета" },
    {
      name: "description",
      content: "Предпросмотр импорта прайса и построчные ошибки",
    },
  ];
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const view = await getPriceImportJob(user.id, params.id);

  if (!view) notFound();

  const url = new URL(request.url);
  const toRow = (row: (typeof view.preview)[number]) => ({
    id: row.id,
    rowNumber: row.rowNumber,
    status: row.status,
    statusLabel: priceImportStatusLabel(row.status),
    name: row.name ?? "—",
    unit: row.unit ?? "",
    priceLabel: moneyLabel(row.priceMinor),
    costLabel: moneyLabel(row.costMinor),
    category: row.category ?? "",
    kindLabel:
      row.kind !== null && isPriceItemKind(row.kind)
        ? priceItemKindLabel(row.kind)
        : "—",
    error: row.error,
    duplicateOfRow: row.duplicateOfRow,
    existingItemId: row.existingItemId,
  });
  const { job, headers, mapping } = view;

  return {
    confirmed: url.searchParams.get("confirmed") === "1",
    job: {
      id: job.id,
      fileName: job.fileName,
      format: job.format,
      state: job.state,
      stateLabel: priceImportStateLabel(job.state),
      stateColor: STATE_COLORS[job.state] ?? "gray",
      failureReason: job.failureReason,
      totalRows: job.totalRows,
      okRows: job.okRows,
      duplicateRows: job.duplicateRows,
      errorRows: job.errorRows,
      writtenRows: job.writtenRows,
      updatedRows: job.updatedRows,
      skippedRows: job.skippedRows,
    },
    headers,
    mapping,
    columns: headers.map((header, index) => ({
      value: String(index),
      label: index + 1 + ". " + (header.length > 0 ? header : "Без названия"),
    })),
    preview: view.preview.map(toRow),
    problems: view.problems.map(toRow),
    duplicates: view.duplicates.map(toRow),
  };
}

function readColumn(
  formData: FormData,
  field: ImportTargetField,
): number | null {
  const raw = formData.get("map_" + field);

  if (typeof raw !== "string" || raw.length === 0) return null;

  const value = Number(raw);

  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function mappingFromForm(formData: FormData): ColumnMapping {
  return {
    name: readColumn(formData, "name"),
    unit: readColumn(formData, "unit"),
    price: readColumn(formData, "price"),
    cost: readColumn(formData, "cost"),
    category: readColumn(formData, "category"),
    sku: readColumn(formData, "sku"),
    supplier: readColumn(formData, "supplier"),
    kind: readColumn(formData, "kind"),
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "cancel") {
    if (!(await cancelPriceImportJob(user.id, params.id))) notFound();

    throw redirect("/price-list/import?canceled=1");
  }

  if (intent === "map") {
    const saved = await savePriceImportMapping(
      user.id,
      params.id,
      mappingFromForm(formData),
    );

    if (!saved.ok) {
      if (saved.reason === "not_found") notFound();

      return data(
        {
          error:
            saved.error ??
            (saved.reason === "completed"
              ? "Импорт уже записан, сопоставление изменить нельзя."
              : "Не удалось сохранить сопоставление."),
        },
        { status: 400 },
      );
    }

    throw redirect("/price-list/import/" + params.id);
  }

  if (intent === "confirm") {
    const raw = formData.get("duplicatePolicy");
    const policy = raw === "skip" || raw === "update" ? raw : null;
    const result = await confirmPriceImportJob(user.id, params.id, policy);

    if (!result.ok) {
      if (result.reason === "not_found") notFound();

      return data(
        {
          error:
            result.reason === "policy_required"
              ? "Выберите, что делать с дубликатами: пропустить или обновить."
              : "Импорт ещё не готов к записи. Обновите страницу.",
        },
        { status: 400 },
      );
    }

    throw redirect("/price-list/import/" + params.id + "?confirmed=1");
  }

  return data({ error: "Неизвестное действие." }, { status: 400 });
}

export default function PriceImportJob({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const {
    job,
    headers,
    mapping,
    columns,
    preview,
    problems,
    duplicates,
    confirmed,
  } = loaderData;
  const mappingIncomplete =
    mapping.name === null || mapping.unit === null || headers.length === 0;
  const hasRows = job.okRows + job.duplicateRows > 0;
  const revalidator = useRevalidator();
  const revalidatorRef = useRef(revalidator);
  const [poll, setPoll] = useState({
    state: job.state,
    count: 0,
    expired: false,
  });
  const polling =
    job.state === "pending" ||
    job.state === "processing" ||
    job.state === "writing";

  // A new job phase gets a fresh two-minute budget. Adjusting state during
  // render is the documented way to react to a changed prop without an effect.
  if (poll.state !== job.state) {
    setPoll({ state: job.state, count: 0, expired: false });
  }

  useEffect(() => {
    revalidatorRef.current = revalidator;
  });

  // A job over the inline row limit is parsed and written by the background
  // tick. The page says the preview will appear by itself, so poll while the
  // server is still working instead of asking for a manual refresh. A stuck
  // job stops after two minutes rather than revalidating an open tab forever.
  useEffect(() => {
    if (!polling || poll.expired || poll.state !== job.state) return;

    const timer = window.setInterval(() => {
      setPoll((current) => {
        if (current.expired) return current;

        const count = current.count + 1;

        return { ...current, count, expired: count >= 40 };
      });

      if (revalidatorRef.current.state === "idle") {
        revalidatorRef.current.revalidate();
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [polling, poll.expired, poll.state, job.state]);

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {job.fileName}
            </Title>
            <Group gap="xs" wrap="wrap">
              <Badge color={job.stateColor} variant="light">
                {job.stateLabel}
              </Badge>
              <Text size="sm" c="dimmed">
                {job.format.toUpperCase()} · строк: {job.totalRows}
              </Text>
            </Group>
          </Stack>
          <Button
            component={Link}
            to="/price-list"
            variant="default"
            style={{ minHeight: 44 }}
          >
            К прайс-листу
          </Button>
        </Group>

        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        {confirmed && job.state !== "failed" ? (
          <Paper withBorder p="md" radius="md">
            <Text size="sm">
              {job.state === "completed"
                ? `Импорт завершён: записано ${job.writtenRows}, обновлено ${job.updatedRows}, пропущено ${job.skippedRows}.`
                : "Импорт подтверждён. Запись идёт в фоне — обновите страницу через несколько секунд."}
            </Text>
          </Paper>
        ) : null}

        {job.failureReason ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap={2}>
              <Text fw={600} size="sm">
                Не удалось обработать файл
              </Text>
              <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                {job.failureReason}
              </Text>
            </Stack>
          </Paper>
        ) : null}

        {(job.state === "pending" && !mappingIncomplete) ||
        job.state === "processing" ||
        job.state === "writing" ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="sm" align="flex-start">
              <Text size="sm">
                {job.state === "pending"
                  ? "Файл в очереди на обработку. Предпросмотр появится через несколько секунд."
                  : job.state === "processing"
                    ? "Файл обрабатывается. Предпросмотр появится после этого шага."
                    : `Записываем строки: ${job.writtenRows + job.updatedRows + job.skippedRows} из ${job.okRows + job.duplicateRows}.`}
              </Text>
              <Form method="get">
                <Button
                  type="submit"
                  variant="default"
                  style={{ minHeight: 44 }}
                >
                  Обновить
                </Button>
              </Form>
              {poll.expired ? (
                <Text size="xs" c="dimmed">
                  Автообновление остановлено. Нажмите «Обновить», чтобы
                  проверить снова.
                </Text>
              ) : null}
            </Stack>
          </Paper>
        ) : null}

        <Paper withBorder p="md" radius="md">
          <Form method="post">
            <input type="hidden" name="intent" value="map" />
            <Stack gap="sm">
              <Title order={2} size="h5">
                Сопоставление колонок
              </Title>
              <Text size="sm" c="dimmed">
                Название и единица обязательны: вместе они определяют дубликат.
                Остальные колонки можно не выбирать.
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
                {IMPORT_TARGET_FIELDS.map((field) => (
                  <NativeSelect
                    key={field}
                    label={IMPORT_FIELD_LABELS[field]}
                    name={"map_" + field}
                    defaultValue={
                      mapping[field] === null ? "" : String(mapping[field])
                    }
                    data={[{ value: "", label: "— не выбрано —" }, ...columns]}
                    styles={{ input: { minHeight: 44 } }}
                  />
                ))}
              </SimpleGrid>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  variant="default"
                  style={{ minHeight: 44 }}
                  disabled={job.state === "completed"}
                >
                  Применить и обновить предпросмотр
                </Button>
                <Text size="xs" c="dimmed">
                  {mappingIncomplete
                    ? "Выберите хотя бы название и единицу."
                    : "Дубли определяются по виду, названию и единице."}
                </Text>
              </Group>
            </Stack>
          </Form>
        </Paper>

        {job.state === "ready" ? (
          <>
            <Paper withBorder p="md" radius="md">
              <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
                <Stack gap={2}>
                  <Text size="xs" c="dimmed">
                    Новых позиций
                  </Text>
                  <Text fw={600}>{job.okRows}</Text>
                </Stack>
                <Stack gap={2}>
                  <Text size="xs" c="dimmed">
                    Дубликатов
                  </Text>
                  <Text fw={600}>{job.duplicateRows}</Text>
                </Stack>
                <Stack gap={2}>
                  <Text size="xs" c="dimmed">
                    Ошибок
                  </Text>
                  <Text fw={600}>{job.errorRows}</Text>
                </Stack>
                <Stack gap={2}>
                  <Text size="xs" c="dimmed">
                    Всего строк
                  </Text>
                  <Text fw={600}>{job.totalRows}</Text>
                </Stack>
              </SimpleGrid>
            </Paper>

            {problems.length > 0 ? (
              <Paper withBorder p="md" radius="md">
                <Stack gap="xs">
                  <Title order={2} size="h5">
                    Строки с ошибками
                  </Title>
                  {problems.map((row) => (
                    <Text
                      key={row.id}
                      size="sm"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      Строка {row.rowNumber}: {row.error}
                    </Text>
                  ))}
                  {job.errorRows > problems.length ? (
                    <Text size="xs" c="dimmed">
                      Показаны первые {problems.length} из {job.errorRows}.
                    </Text>
                  ) : null}
                </Stack>
              </Paper>
            ) : null}

            {duplicates.length > 0 ? (
              <Paper withBorder p="md" radius="md">
                <Stack gap="xs">
                  <Title order={2} size="h5">
                    Дубликаты
                  </Title>
                  <Text size="sm" c="dimmed">
                    Эти строки совпадают с прайсом или с более ранней строкой
                    файла по виду, названию и единице. Без вашего выбора они не
                    запишутся.
                  </Text>
                  {duplicates.map((row) => (
                    <Text
                      key={row.id}
                      size="sm"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      Строка {row.rowNumber}: {row.name} · {row.unit} —{" "}
                      {row.existingItemId
                        ? "уже есть в прайсе"
                        : `повторяет строку ${row.duplicateOfRow}`}
                    </Text>
                  ))}
                  {job.duplicateRows > duplicates.length ? (
                    <Text size="xs" c="dimmed">
                      Показаны первые {duplicates.length} из {job.duplicateRows}
                      .
                    </Text>
                  ) : null}
                </Stack>
              </Paper>
            ) : null}

            <Paper withBorder p="md" radius="md">
              <Stack gap="sm">
                <Title order={2} size="h5">
                  Предпросмотр
                </Title>
                <Table.ScrollContainer minWidth={640}>
                  <Table striped highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Строка</Table.Th>
                        <Table.Th>Название</Table.Th>
                        <Table.Th>Ед.</Table.Th>
                        <Table.Th>Цена</Table.Th>
                        <Table.Th>Себестоимость</Table.Th>
                        <Table.Th>Вид</Table.Th>
                        <Table.Th>Статус</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {preview.map((row) => (
                        <Table.Tr key={row.id}>
                          <Table.Td>{row.rowNumber}</Table.Td>
                          <Table.Td>{row.name}</Table.Td>
                          <Table.Td>{row.unit}</Table.Td>
                          <Table.Td>{row.priceLabel}</Table.Td>
                          <Table.Td>{row.costLabel}</Table.Td>
                          <Table.Td>{row.kindLabel}</Table.Td>
                          <Table.Td>
                            <Badge
                              color={STATUS_COLORS[row.status] ?? "gray"}
                              variant="light"
                            >
                              {row.statusLabel}
                            </Badge>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
                <Text size="xs" c="dimmed">
                  Показаны первые {preview.length} строк.
                </Text>
              </Stack>
            </Paper>

            <Paper withBorder p="md" radius="md">
              <Form method="post">
                <input type="hidden" name="intent" value="confirm" />
                <Stack gap="md">
                  {job.duplicateRows > 0 ? (
                    <Radio.Group
                      name="duplicatePolicy"
                      label="Что делать с дубликатами"
                      description="Это решение не применяется молча: без него импорт не начнётся."
                      required
                    >
                      <Stack gap="xs" mt="xs">
                        <Radio
                          value="skip"
                          label="Пропустить дубликаты и оставить текущие цены"
                        />
                        <Radio
                          value="update"
                          label="Обновить существующие позиции ценами из файла"
                        />
                      </Stack>
                    </Radio.Group>
                  ) : (
                    <input type="hidden" name="duplicatePolicy" value="skip" />
                  )}
                  <Group gap="sm" wrap="wrap">
                    <Button
                      type="submit"
                      style={{ minHeight: 44 }}
                      disabled={!hasRows}
                    >
                      Импортировать
                    </Button>
                    <Text size="xs" c="dimmed">
                      {hasRows
                        ? "Запись начнётся только после этого нажатия."
                        : "В файле нет строк, которые можно записать."}
                    </Text>
                  </Group>
                </Stack>
              </Form>
            </Paper>
          </>
        ) : null}

        {job.state === "completed" ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="sm" align="flex-start">
              <Title order={2} size="h5">
                Итог импорта
              </Title>
              <Text size="sm">
                Записано новых: {job.writtenRows}. Обновлено: {job.updatedRows}.
                Пропущено: {job.skippedRows}. Ошибок в файле: {job.errorRows}.
              </Text>
              <Button
                component={Link}
                to="/price-list"
                style={{ minHeight: 44 }}
              >
                Открыть прайс-лист
              </Button>
            </Stack>
          </Paper>
        ) : null}

        {job.state !== "completed" ? (
          <Form method="post">
            <input type="hidden" name="intent" value="cancel" />
            <Button
              type="submit"
              variant="default"
              color="red"
              style={{ minHeight: 44 }}
            >
              Отменить импорт
            </Button>
          </Form>
        ) : null}
      </Stack>
    </Container>
  );
}
