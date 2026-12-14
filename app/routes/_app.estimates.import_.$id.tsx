import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  NativeSelect,
  Paper,
  Radio,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates.import_.$id";
import { EstimatePaywall } from "../components/EstimatePaywall";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import {
  ESTIMATE_IMPORT_DEFAULT_SECTION,
  ESTIMATE_IMPORT_MAX_ROWS,
  ESTIMATE_IMPORT_TITLE_MAX,
  type EstimateImportDraft,
} from "../lib/ai/estimate-import";
import {
  cancelEstimateImport,
  confirmEstimateImport,
  getEstimateImportJob,
  listImportTargetEstimates,
  saveEstimateImportRows,
  type EstimateImportQuota,
  type EstimateImportRowView,
} from "../lib/ai/estimate-import.server";
import { formatRub } from "../lib/utils/money";
import { submissionPhase } from "../lib/utils/forms";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: (loaderData?.job.title ?? "Импорт сметы") + " – Смета",
    },
    {
      name: "description",
      content: "Проверьте строки старой сметы перед переносом",
    },
  ];
}

function notFound(): never {
  throw new Response("Импорт не найден", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const view = await getEstimateImportJob(user.id, params.id);

  if (!view) notFound();

  const targets = await listImportTargetEstimates(user.id);

  return {
    job: view.job,
    rows: view.rows,
    quota: view.quota,
    targets,
  };
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function editsFromForm(formData: FormData): EstimateImportDraft[] {
  const rawCount = Number(text(formData, "rowCount"));
  const count = Math.min(
    ESTIMATE_IMPORT_MAX_ROWS,
    Number.isSafeInteger(rawCount) && rawCount > 0 ? rawCount : 0,
  );
  const rows: EstimateImportDraft[] = [];

  for (let index = 0; index < count; index += 1) {
    const prefix = "row-" + index + "-";
    const rowNumber = Number(text(formData, prefix + "number"));

    if (!Number.isSafeInteger(rowNumber) || rowNumber < 1) continue;

    rows.push({
      rowNumber,
      kind:
        text(formData, prefix + "kind") === "material" ? "material" : "work",
      name: text(formData, prefix + "name"),
      unit: text(formData, prefix + "unit"),
      quantity: text(formData, prefix + "quantity"),
      price: text(formData, prefix + "price"),
      section: text(formData, prefix + "section"),
      accepted: text(formData, prefix + "accepted") === "1",
    });
  }

  return rows;
}

const intentSchema = z.enum(["confirm", "cancel", "revalidate"]);

export type EstimateImportActionData = {
  error?: string;
  rows?: EstimateImportRowView[];
  quota?: EstimateImportQuota;
  paywall?: { limit: number; used: number };
};

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data<EstimateImportActionData>(
      { error: "Неизвестное действие." },
      { status: 400 },
    );
  }

  const job = await getEstimateImportJob(user.id, params.id);

  if (!job) notFound();

  if (intent.data === "cancel") {
    if (!(await cancelEstimateImport(user.id, params.id))) notFound();

    throw redirect("/estimates/import?canceled=1");
  }

  const edits = editsFromForm(formData);

  if (intent.data === "revalidate") {
    const saved = await saveEstimateImportRows(user.id, params.id, edits);

    if (!saved.ok) notFound();

    return data<EstimateImportActionData>({
      rows: saved.rows,
      quota: saved.quota,
    });
  }

  const result = await confirmEstimateImport(user.id, params.id, {
    rows: edits,
    targetEstimate: text(formData, "targetEstimate") === "1",
    targetPriceList: text(formData, "targetPriceList") === "1",
    existingEstimateId: text(formData, "existingEstimateId") || null,
    title: text(formData, "title").slice(0, ESTIMATE_IMPORT_TITLE_MAX),
    duplicatePolicy:
      text(formData, "duplicatePolicy") === "skip"
        ? "skip"
        : text(formData, "duplicatePolicy") === "update"
          ? "update"
          : null,
  });

  if (result.ok) {
    if (result.estimateId) {
      throw redirect("/estimates/" + result.estimateId);
    }

    throw redirect(
      "/price-list?imported=" +
        (result.writtenPriceItems + result.updatedPriceItems),
    );
  }

  if (result.reason === "not_found") notFound();

  return data<EstimateImportActionData>(
    {
      error: result.message,
      rows: result.rows,
      quota: result.quota,
      ...(result.reason === "limit"
        ? {
            paywall: {
              limit: result.access?.limit ?? 0,
              used: result.access?.used ?? 0,
            },
          }
        : {}),
    },
    { status: result.reason === "limit" ? 402 : 400 },
  );
}

function RowCard({
  row,
  index,
}: {
  row: EstimateImportRowView;
  index: number;
}) {
  const prefix = "row-" + index + "-";
  const duplicateNote =
    row.existingPriceItemId !== null
      ? "уже есть в прайсе"
      : row.duplicateOfRow !== null
        ? "повторяет строку " + row.duplicateOfRow
        : null;

  return (
    <Paper withBorder p="md" radius="md" data-testid="estimate-import-row">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Group gap="sm" wrap="wrap" align="center">
            <Checkbox
              name={prefix + "accepted"}
              value="1"
              label="Оставить"
              defaultChecked={row.accepted}
            />
            <Badge variant="light">Строка {row.rowNumber}</Badge>
            <Badge
              color={
                row.status === "error"
                  ? "red"
                  : row.status === "duplicate"
                    ? "yellow"
                    : "green"
              }
              variant="light"
            >
              {row.status === "error"
                ? "Ошибка"
                : row.status === "duplicate"
                  ? "Дубликат"
                  : "Новая"}
            </Badge>
          </Group>
          <Stack gap={0} align="flex-end">
            <Text fw={600}>
              {row.totalMinor === null ? "—" : formatRub(row.totalMinor)}
            </Text>
            <Text size="xs" c="dimmed">
              количество × цена
            </Text>
          </Stack>
        </Group>

        {row.error ? (
          <Text size="sm" c="red">
            {row.error}
          </Text>
        ) : null}
        {duplicateNote ? (
          <Text size="sm" c="dimmed">
            {duplicateNote}
          </Text>
        ) : null}

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput
            name={prefix + "name"}
            label="Название"
            defaultValue={row.name}
            maxLength={500}
            size="sm"
          />
          <TextInput
            name={prefix + "unit"}
            label="Единица"
            defaultValue={row.unit}
            maxLength={50}
            size="sm"
          />
          <TextInput
            name={prefix + "quantity"}
            label="Количество"
            defaultValue={row.quantity}
            inputMode="decimal"
            size="sm"
          />
          <TextInput
            name={prefix + "price"}
            label="Цена за единицу, ₽"
            defaultValue={row.price}
            inputMode="decimal"
            size="sm"
          />
          <NativeSelect
            name={prefix + "kind"}
            label="Вид"
            defaultValue={row.kind}
            size="sm"
            data={[
              { value: "work", label: "Работа" },
              { value: "material", label: "Материал" },
            ]}
          />
          <TextInput
            name={prefix + "section"}
            label="Раздел"
            defaultValue={row.section || ESTIMATE_IMPORT_DEFAULT_SECTION}
            maxLength={200}
            size="sm"
          />
        </SimpleGrid>
        <input type="hidden" name={prefix + "number"} value={row.rowNumber} />
      </Stack>
    </Paper>
  );
}

export default function EstimateImportPreview({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const rows = actionData?.rows ?? loaderData.rows;
  const quota = actionData?.quota ?? loaderData.quota;
  const confirming =
    submissionPhase(navigation, {
      path: "/estimates/import/" + loaderData.job.id,
      intent: "confirm",
    }).phase === "submitting";
  const revalidating =
    submissionPhase(navigation, {
      path: "/estimates/import/" + loaderData.job.id,
      intent: "revalidate",
    }).phase === "submitting";
  const duplicateCount = rows.filter(
    (row) => row.existingPriceItemId !== null,
  ).length;

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Предпросмотр импорта"
          description={
            <span style={{ display: "block", overflowWrap: "anywhere" }}>
              {loaderData.job.fileName} · строк: {rows.length}. Проверьте
              названия, единицы, количества и цены. Запишутся только отмеченные
              строки.
            </span>
          }
          actions={
            <Button
              component={Link}
              to="/estimates/import"
              variant="default"
              leftSection={<IconArrowLeft size={18} stroke={2} />}
            >
              Другой файл
            </Button>
          }
        />

        <Alert color="yellow" title="Черновик, проверьте">
          Строки с ошибками и дубликаты видны построчно. ИИ не придумывает цены:
          все суммы взяты из вашего файла. Пустые или неверные строки не
          записываются.
        </Alert>

        {loaderData.job.note ? (
          <DataPanel title="Примечание к файлу">
            <Text size="sm" style={{ overflowWrap: "anywhere" }}>
              {loaderData.job.note}
            </Text>
          </DataPanel>
        ) : null}

        {actionData?.error ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        {actionData?.paywall ? (
          <EstimatePaywall
            limit={actionData.paywall.limit}
            used={actionData.paywall.used}
          />
        ) : null}

        <DataPanel title="Сводка">
          <Group gap="sm" wrap="wrap">
            <Badge variant="light">Всего: {rows.length}</Badge>
            <Badge color="green" variant="light">
              Новых: {rows.filter((row) => row.status === "ok").length}
            </Badge>
            <Badge color="yellow" variant="light">
              Дубликатов:{" "}
              {rows.filter((row) => row.status === "duplicate").length}
            </Badge>
            <Badge color="red" variant="light">
              Ошибок: {rows.filter((row) => row.status === "error").length}
            </Badge>
            <Text size="sm" c="dimmed">
              ИИ-импорты: {quota.used} из {quota.limit}
            </Text>
          </Group>
        </DataPanel>

        <Form method="post">
          <Stack gap="lg">
            <input type="hidden" name="rowCount" value={rows.length} />

            <DataPanel title="Куда перенести">
              <Stack gap="sm">
                <Checkbox
                  name="targetEstimate"
                  value="1"
                  label="В смету"
                  defaultChecked
                  size="sm"
                />
                <Checkbox
                  name="targetPriceList"
                  value="1"
                  label="В прайс-лист"
                  description="Позиции добавятся в справочник. Дубликаты потребуют решения."
                  defaultChecked={false}
                  size="sm"
                />
                <TextInput
                  name="title"
                  label="Название новой сметы"
                  defaultValue={loaderData.job.title}
                  maxLength={ESTIMATE_IMPORT_TITLE_MAX}
                  size="sm"
                />
                <NativeSelect
                  name="existingEstimateId"
                  label="Или добавьте в существующий черновик"
                  defaultValue=""
                  size="sm"
                  data={[
                    { value: "", label: "Создать новую смету" },
                    ...loaderData.targets.map((target) => ({
                      value: target.id,
                      label: target.title,
                    })),
                  ]}
                />
                {duplicateCount > 0 ? (
                  <Radio.Group
                    name="duplicatePolicy"
                    label="Что делать с позициями, которые уже есть в прайсе"
                  >
                    <Group gap="md" mt={4}>
                      <Radio value="skip" label="Пропустить дубликаты" />
                      <Radio value="update" label="Обновить цены" />
                    </Group>
                  </Radio.Group>
                ) : null}
              </Stack>
            </DataPanel>

            <Stack gap="sm">
              {rows.map((row, index) => (
                <RowCard key={row.id} row={row} index={index} />
              ))}
            </Stack>

            <Group gap="sm" wrap="wrap">
              <Button
                type="submit"
                name="intent"
                value="confirm"
                size="sm"
                loading={confirming}
                data-testid="estimate-import-confirm"
              >
                Перенести отмеченные строки
              </Button>
              <Button
                type="submit"
                name="intent"
                value="revalidate"
                variant="default"
                size="sm"
                loading={revalidating}
              >
                Проверить правки
              </Button>
            </Group>
          </Stack>
        </Form>

        <Form method="post">
          <input type="hidden" name="intent" value="cancel" />
          <Button type="submit" variant="subtle" color="red" size="sm">
            Отменить импорт
          </Button>
        </Form>
      </PageGrid>
    </PageShell>
  );
}
