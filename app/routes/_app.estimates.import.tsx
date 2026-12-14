import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  FileInput,
  Group,
  Stack,
  Text,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import { data, Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/_app.estimates.import";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import {
  ESTIMATE_IMPORT_FILE_HELP,
  ESTIMATE_IMPORT_MAX_BYTES,
} from "../lib/ai/estimate-import";
import {
  createEstimateImportJob,
  getEstimateImportQuota,
  listEstimateImports,
  type EstimateImportQuota,
} from "../lib/ai/estimate-import.server";
import { formatRuDate } from "../lib/utils/dates";
import { submissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Импорт старой сметы – Смета" },
    {
      name: "description",
      content:
        "Загрузите старую смету из Excel или CSV: предпросмотр, правка строк и перенос в смету или прайс",
    },
  ];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const [quota, jobs] = await Promise.all([
    getEstimateImportQuota(user.id),
    listEstimateImports(user.id, 10),
  ]);
  const url = new URL(request.url);

  return {
    quota,
    canceled: url.searchParams.get("canceled") === "1",
    jobs: jobs.map((job) => ({
      ...job,
      createdAt: formatRuDate(job.createdAt),
    })),
  };
}

type UploadActionData = {
  error: string;
  quota: EstimateImportQuota;
};

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();

  if (formData.get("intent") !== "upload") {
    return data<UploadActionData>(
      {
        error: "Неизвестное действие.",
        quota: await getEstimateImportQuota(user.id),
      },
      { status: 400 },
    );
  }

  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    return data<UploadActionData>(
      {
        error: "Выберите файл старой сметы.",
        quota: await getEstimateImportQuota(user.id),
      },
      { status: 400 },
    );
  }

  if (file.size > ESTIMATE_IMPORT_MAX_BYTES) {
    return data<UploadActionData>(
      {
        error: "Файл больше 5 МБ.",
        quota: await getEstimateImportQuota(user.id),
      },
      { status: 413 },
    );
  }

  const created = await createEstimateImportJob(user.id, {
    fileName: file.name,
    mimeType: file.type,
    bytes: new Uint8Array(await file.arrayBuffer()),
  });

  if (!created.ok) {
    return data<UploadActionData>(
      { error: created.error, quota: created.quota },
      { status: created.reason === "quota" ? 402 : 400 },
    );
  }

  throw redirect("/estimates/import/" + created.jobId);
}

export default function EstimateImport({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const uploading =
    submissionPhase(navigation, {
      path: "/estimates/import",
      intent: "upload",
    }).phase === "submitting";
  const quota = actionData?.quota ?? loaderData.quota;

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Импорт старой сметы"
          description="Загрузите старую смету, проверьте строки и перенесите их в новую смету или свой прайс. Ничего не запишется без вашего подтверждения."
          actions={
            <Button
              component={Link}
              to="/estimates"
              variant="default"
              leftSection={<IconArrowLeft size={18} stroke={2} />}
            >
              К сметам
            </Button>
          }
        />

        <Alert color="yellow" title="Что распознаётся">
          CSV и Excel (.xlsx). Старый .xls, PDF и фото пока не читаются: мы не
          имитируем распознавание, а честно просим сохранить таблицу как .xlsx
          или CSV. Если формат не поддерживается, лимит ИИ не списывается.
        </Alert>

        {loaderData.canceled ? (
          <Alert color="blue" variant="light">
            <Text size="sm">
              Импорт отменён, в смету и прайс ничего не записано.
            </Text>
          </Alert>
        ) : null}

        {actionData && "error" in actionData && actionData.error ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <DataPanel title="Загрузка файла">
          <Form method="post" encType="multipart/form-data">
            <input type="hidden" name="intent" value="upload" />
            <Stack gap="sm">
              <FileInput
                label="Файл старой сметы"
                name="file"
                accept=".csv,.xlsx,.xls,.pdf,.jpg,.jpeg,.png,.webp,.heic,.gif,.bmp,.tif,.tiff,text/csv,application/pdf,image/*"
                description={ESTIMATE_IMPORT_FILE_HELP}
                placeholder="Выберите CSV или Excel"
                required
                size="sm"
                data-testid="estimate-import-file"
              />
              <Text size="sm" c="dimmed" data-testid="estimate-import-quota">
                ИИ-импорты в этом месяце: {quota.used} из {quota.limit}.
                Осталось: {quota.remaining}.
              </Text>
              <Button
                type="submit"
                size="sm"
                loading={uploading}
                disabled={quota.remaining <= 0}
                w={{ base: "100%", sm: "auto" }}
                style={{ alignSelf: "flex-start" }}
              >
                Загрузить и показать предпросмотр
              </Button>
            </Stack>
          </Form>
        </DataPanel>

        <DataPanel title="Как это работает">
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              ИИ смотрит только на строку заголовков и подсказывает, где
              название, единица, количество и цена. Строки и цены читаются из
              вашего файла на сервере — модель их не получает. Затем вы
              проверяете каждую строку, снимаете мусор и выбираете, куда
              перенести позиции.
            </Text>
            <Text size="sm" c="dimmed">
              Предпросмотр хранится 30 дней и удаляется при отмене или после
              подтверждения. Сам загруженный файл не сохраняется.
            </Text>
          </Stack>
        </DataPanel>

        {loaderData.jobs.length > 0 ? (
          <DataPanel title="Последние импорты">
            <Stack gap={0}>
              {loaderData.jobs.map((job, index) => (
                <Box key={job.id}>
                  {index === 0 ? null : <Divider />}
                  <Group
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="sm"
                    py="sm"
                  >
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Text
                        size="sm"
                        fw={600}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {job.fileName}
                      </Text>
                      <Text size="sm" c="dimmed">
                        {job.createdAt} · {job.format.toUpperCase()} · строк:{" "}
                        {job.totalRows}
                      </Text>
                    </Stack>
                    <Group gap="sm" wrap="wrap">
                      <Badge variant="light">Предпросмотр</Badge>
                      <Button
                        component={Link}
                        to={"/estimates/import/" + job.id}
                        variant="default"
                        size="sm"
                      >
                        Открыть
                      </Button>
                    </Group>
                  </Group>
                </Box>
              ))}
            </Stack>
          </DataPanel>
        ) : null}
      </PageGrid>
    </PageShell>
  );
}
