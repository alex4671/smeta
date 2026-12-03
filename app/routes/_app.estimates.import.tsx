import {
  Alert,
  Badge,
  Button,
  Container,
  FileInput,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import { data, Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/_app.estimates.import";
import { Notification } from "../components/Notification";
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
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Импорт старой сметы
            </Title>
            <Text c="dimmed" size="sm">
              Загрузите старую смету, проверьте строки и перенесите их в новую
              смету или свой прайс. Ничего не запишется без вашего
              подтверждения.
            </Text>
          </Stack>
          <Button
            component={Link}
            to="/estimates"
            variant="default"
            leftSection={<IconArrowLeft size={18} stroke={2} />}
            style={{ minHeight: 44 }}
          >
            К сметам
          </Button>
        </Group>

        <Alert color="yellow" title="Что распознаётся">
          CSV и Excel (.xlsx). Старый .xls, PDF и фото пока не читаются: мы не
          имитируем распознавание, а честно просим сохранить таблицу как .xlsx
          или CSV. Если формат не поддерживается, лимит ИИ не списывается.
        </Alert>

        {loaderData.canceled ? (
          <Paper withBorder p="md" radius="md">
            <Text size="sm">
              Импорт отменён, в смету и прайс ничего не записано.
            </Text>
          </Paper>
        ) : null}

        {actionData && "error" in actionData && actionData.error ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <Paper withBorder p="md" radius="md">
          <Form method="post" encType="multipart/form-data">
            <input type="hidden" name="intent" value="upload" />
            <Stack gap="md">
              <FileInput
                label="Файл старой сметы"
                name="file"
                accept=".csv,.xlsx,.xls,.pdf,.jpg,.jpeg,.png,.webp,.heic,.gif,.bmp,.tif,.tiff,text/csv,application/pdf,image/*"
                description={ESTIMATE_IMPORT_FILE_HELP}
                placeholder="Выберите CSV или Excel"
                required
                styles={{ input: { minHeight: 44 } }}
                data-testid="estimate-import-file"
              />
              <Text size="sm" c="dimmed" data-testid="estimate-import-quota">
                ИИ-импорты в этом месяце: {quota.used} из {quota.limit}.
                Осталось: {quota.remaining}.
              </Text>
              <Button
                type="submit"
                loading={uploading}
                disabled={quota.remaining <= 0}
                style={{ minHeight: 44 }}
                w={{ base: "100%", sm: "auto" }}
              >
                Загрузить и показать предпросмотр
              </Button>
            </Stack>
          </Form>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            <Title order={2} size="h5">
              Как это работает
            </Title>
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
        </Paper>

        {loaderData.jobs.length > 0 ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                Последние импорты
              </Title>
              {loaderData.jobs.map((job) => (
                <Paper key={job.id} withBorder p="sm" radius="sm">
                  <Group
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="sm"
                  >
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Text fw={600} style={{ overflowWrap: "anywhere" }}>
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
                        style={{ minHeight: 44 }}
                      >
                        Открыть
                      </Button>
                    </Group>
                  </Group>
                </Paper>
              ))}
            </Stack>
          </Paper>
        ) : null}
      </Stack>
    </Container>
  );
}
