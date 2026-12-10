import {
  Anchor,
  Badge,
  Button,
  Container,
  FileInput,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect } from "react-router";

import type { Route } from "./+types/_app.price-list.import";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import {
  IMPORT_MAX_BYTES,
  type ImportFormat,
} from "../lib/price-list/import-file";
import {
  createPriceImportJob,
  listPriceImportJobs,
} from "../lib/price-list/import.server";
import { priceImportStateLabel } from "../lib/price-list/import-view";
import { isPriceItemKind } from "../lib/price-list/price-items";
import { formatRuDate } from "../lib/utils/dates";

export function meta() {
  return [
    { title: "Импорт прайса – Смета" },
    {
      name: "description",
      content: "Загрузить прайс из Excel или CSV с предпросмотром и отчётом",
    },
  ];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const jobs = await listPriceImportJobs(user.id, 10);
  const url = new URL(request.url);

  return {
    canceled: url.searchParams.get("canceled") === "1",
    jobs: jobs.map((job) => ({
      id: job.id,
      fileName: job.fileName,
      format: job.format as ImportFormat,
      state: job.state,
      stateLabel: priceImportStateLabel(job.state),
      createdAt: formatRuDate(job.createdAt),
      totalRows: job.totalRows,
      writtenRows: job.writtenRows,
      updatedRows: job.updatedRows,
      errorRows: job.errorRows,
    })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();

  if (formData.get("intent") !== "upload") {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    return data({ error: "Выберите файл прайса." }, { status: 400 });
  }

  const rawKind = formData.get("defaultKind");
  const defaultKind = isPriceItemKind(rawKind) ? rawKind : "work";
  const created = await createPriceImportJob(
    user.id,
    {
      fileName: file.name,
      mimeType: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    },
    defaultKind,
  );

  if (!created.ok) {
    return data({ error: created.error }, { status: 400 });
  }

  throw redirect("/price-list/import/" + created.jobId);
}

export default function PriceImport({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { jobs, canceled } = loaderData;

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Импорт прайса
            </Title>
            <Text c="dimmed" size="sm">
              Загрузите CSV или Excel, сверьте строки и только потом запишите их
              в прайс-лист.
            </Text>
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

        {canceled ? (
          <Paper withBorder p="md" radius="md">
            <Text size="sm">Импорт отменён, в прайс ничего не записано.</Text>
          </Paper>
        ) : null}

        {actionData && "error" in actionData ? (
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
                label="Файл прайса"
                name="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                description={`CSV или Excel (.xlsx), до ${Math.round(IMPORT_MAX_BYTES / (1024 * 1024))} МБ. Заголовки колонок — в первой строке.`}
                placeholder="Выберите файл"
                required
                styles={{ input: { minHeight: 44 } }}
              />
              <Anchor
                href="/templates/price-list-example.csv"
                download
                size="sm"
              >
                Скачать пример CSV с колонками
              </Anchor>
              <NativeSelect
                label="Вид по умолчанию"
                name="defaultKind"
                description="Используется, только если в файле нет колонки с видом."
                defaultValue="work"
                data={[
                  { value: "work", label: "Работа" },
                  { value: "material", label: "Материал" },
                ]}
                styles={{ input: { minHeight: 44 } }}
              />
              <Button
                type="submit"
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
              После загрузки вы сопоставите колонки файла с названием, единицей,
              ценой, себестоимостью, категорией, артикулом, поставщиком и видом.
              Предпросмотр показывает первые строки и построчные ошибки. Дубли
              по названию и единице не записываются без вашего решения.
            </Text>
            <Text size="sm" c="dimmed">
              Файл до 500 строк обрабатывается сразу, больший — в фоне: страница
              сама покажет, когда предпросмотр будет готов.
            </Text>
          </Stack>
        </Paper>

        {jobs.length > 0 ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                Последние импорты
              </Title>
              {jobs.map((job) => (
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
                      {job.writtenRows > 0 || job.updatedRows > 0 ? (
                        <Text size="sm" c="dimmed">
                          Записано: {job.writtenRows} · обновлено:{" "}
                          {job.updatedRows} · ошибок: {job.errorRows}
                        </Text>
                      ) : null}
                    </Stack>
                    <Group gap="sm" wrap="wrap">
                      <Badge variant="light">{job.stateLabel}</Badge>
                      <Button
                        component={Link}
                        to={"/price-list/import/" + job.id}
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
