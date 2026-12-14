import {
  Badge,
  Button,
  Divider,
  Group,
  NativeSelect,
  Radio,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { data, Form, Link, redirect, useRevalidator } from "react-router";

import type { Route } from "./+types/_app.price-list.import_.$id";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageShell } from "../components/layout/PageShell";
import {
  SidebarActionRow,
  SidebarActions,
  SidebarPanel,
  SidebarStats,
  SidebarTitleBlock,
} from "../components/layout/SidebarPanel";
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
  const showProgress =
    (job.state === "pending" && !mappingIncomplete) ||
    job.state === "processing" ||
    job.state === "writing";
  const hasStats = job.state === "ready" || job.state === "completed";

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
    <PageShell>
      <PageGrid
        sidebar={
          <SidebarPanel>
            <SidebarTitleBlock
              title={job.fileName}
              badges={
                <Badge color={job.stateColor} variant="light">
                  {job.stateLabel}
                </Badge>
              }
              meta={`${job.format.toUpperCase()} · строк: ${job.totalRows}`}
            />

            {hasStats ? (
              <>
                <Divider />
                <SidebarStats
                  items={[
                    { label: "Новых позиций", value: job.okRows },
                    { label: "Дубликатов", value: job.duplicateRows },
                    { label: "Ошибок", value: job.errorRows },
                    { label: "Всего строк", value: job.totalRows },
                  ]}
                />
              </>
            ) : null}

            <Divider />

            <SidebarActions>
              <Button component={Link} to="/price-list" size="sm" fullWidth>
                К прайс-листу
              </Button>
              {showProgress || job.state !== "completed" ? (
                <SidebarActionRow>
                  {showProgress ? (
                    <Form method="get">
                      <Button type="submit" size="xs" variant="default">
                        Обновить
                      </Button>
                    </Form>
                  ) : null}
                  {job.state !== "completed" ? (
                    <Form method="post">
                      <input type="hidden" name="intent" value="cancel" />
                      <Button
                        type="submit"
                        size="xs"
                        variant="default"
                        color="red"
                      >
                        Отменить импорт
                      </Button>
                    </Form>
                  ) : null}
                </SidebarActionRow>
              ) : null}
            </SidebarActions>
          </SidebarPanel>
        }
      >
        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        {confirmed && job.state !== "failed" ? (
          <DataPanel title="Статус импорта">
            <Text size="sm">
              {job.state === "completed"
                ? `Импорт завершён: записано ${job.writtenRows}, обновлено ${job.updatedRows}, пропущено ${job.skippedRows}.`
                : "Импорт подтверждён. Запись идёт в фоне — обновите страницу через несколько секунд."}
            </Text>
          </DataPanel>
        ) : null}

        {job.failureReason ? (
          <DataPanel title="Не удалось обработать файл">
            <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {job.failureReason}
            </Text>
          </DataPanel>
        ) : null}

        {showProgress ? (
          <DataPanel title="Обработка файла">
            <Stack gap="sm" align="flex-start">
              <Text size="sm">
                {job.state === "pending"
                  ? "Файл в очереди на обработку. Предпросмотр появится через несколько секунд."
                  : job.state === "processing"
                    ? "Файл обрабатывается. Предпросмотр появится после этого шага."
                    : `Записываем строки: ${job.writtenRows + job.updatedRows + job.skippedRows} из ${job.okRows + job.duplicateRows}.`}
              </Text>
              {poll.expired ? (
                <Text size="xs" c="dimmed">
                  Автообновление остановлено. Нажмите «Обновить», чтобы
                  проверить снова.
                </Text>
              ) : null}
            </Stack>
          </DataPanel>
        ) : null}

        <DataPanel
          title="Сопоставление колонок"
          description="Название и единица обязательны: вместе они определяют дубликат. Остальные колонки можно не выбирать."
        >
          <Form method="post">
            <input type="hidden" name="intent" value="map" />
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="sm">
                {IMPORT_TARGET_FIELDS.map((field) => (
                  <NativeSelect
                    key={field}
                    size="sm"
                    label={IMPORT_FIELD_LABELS[field]}
                    name={"map_" + field}
                    defaultValue={
                      mapping[field] === null ? "" : String(mapping[field])
                    }
                    data={[{ value: "", label: "— не выбрано —" }, ...columns]}
                  />
                ))}
              </SimpleGrid>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  size="sm"
                  variant="default"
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
        </DataPanel>

        {job.state === "ready" ? (
          <>
            {problems.length > 0 ? (
              <DataPanel title="Строки с ошибками">
                <Stack gap="xs">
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
              </DataPanel>
            ) : null}

            {duplicates.length > 0 ? (
              <DataPanel
                title="Дубликаты"
                description="Эти строки совпадают с прайсом или с более ранней строкой файла по виду, названию и единице. Без вашего выбора они не запишутся."
              >
                <Stack gap="xs">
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
              </DataPanel>
            ) : null}

            <DataPanel title="Предпросмотр">
              <Stack gap="sm">
                <Table.ScrollContainer minWidth={640}>
                  <Table
                    highlightOnHover
                    verticalSpacing="xs"
                    style={{ fontSize: "var(--mantine-font-size-sm)" }}
                  >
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
            </DataPanel>

            <DataPanel title="Подтверждение импорта">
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
                    <Button type="submit" size="sm" disabled={!hasRows}>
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
            </DataPanel>
          </>
        ) : null}

        {job.state === "completed" ? (
          <DataPanel title="Итог импорта">
            <Stack gap="sm" align="flex-start">
              <Text size="sm">
                Записано новых: {job.writtenRows}. Обновлено: {job.updatedRows}.
                Пропущено: {job.skippedRows}. Ошибок в файле: {job.errorRows}.
              </Text>
              <Button component={Link} to="/price-list" size="sm">
                Открыть прайс-лист
              </Button>
            </Stack>
          </DataPanel>
        ) : null}
      </PageGrid>
    </PageShell>
  );
}
