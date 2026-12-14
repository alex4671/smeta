import {
  Alert,
  Box,
  Button,
  Divider,
  FileInput,
  Group,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconHome from "@tabler/icons-react/icons/IconHome";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.floor-plans._index";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import {
  createFloorPlan,
  listFloorPlans,
  readFloorPlanUpload,
} from "../lib/floor-plan/floor-plan.server";
import { exceedsFloorPlanRequestLimit } from "../lib/floor-plan/floor-plan";
import { formatRuDate } from "../lib/utils/dates";
import { submissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Планировка по фото – Смета" },
    {
      name: "description",
      content:
        "Загрузите планировку как справочник и введите комнаты, площади и проёмы",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const plans = await listFloorPlans(user.id);

  return { plans };
}

const intentSchema = z.enum(["create", "upload"]);

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "create") {
    const created = await createFloorPlan(user.id);

    if (!created.ok) return data({ error: created.error }, { status: 400 });

    throw redirect("/floor-plans/" + created.planId);
  }

  if (exceedsFloorPlanRequestLimit(request)) {
    return data({ error: "Файл планировки больше 10 МБ." }, { status: 413 });
  }

  const file = await readFloorPlanUpload(formData);

  if (!file) {
    return data({ error: "Выберите файл планировки." }, { status: 400 });
  }

  const titleValue = formData.get("title");
  const created = await createFloorPlan(user.id, {
    title: typeof titleValue === "string" ? titleValue : "",
    file,
  });

  if (!created.ok) {
    return data({ error: created.error }, { status: 400 });
  }

  throw redirect("/floor-plans/" + created.planId);
}

export default function FloorPlans({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const creating =
    submissionPhase(navigation, { path: "/floor-plans", intent: "create" })
      .phase === "submitting";
  const uploading =
    submissionPhase(navigation, { path: "/floor-plans", intent: "upload" })
      .phase === "submitting";

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Планировка по фото"
          description="Загрузите фото или PDF как справочник и введите комнаты, площади и проёмы. Из подтверждённых комнат соберём черновик сметы по вашему прайсу."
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

        <Alert color="yellow" title="Размеры проверяет человек">
          Распознавание фото и PDF пока недоступно: мы не имитируем компьютерное
          зрение. Файл остаётся справочником, а комнаты вы вводите или правите
          вручную. Смета всегда создаётся черновиком и никуда не отправляется
          сама.
        </Alert>

        {actionData && "error" in actionData && actionData.error ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <DataPanel
          title="Загрузить файл планировки"
          description="JPG, PNG, WEBP или PDF до 10 МБ. Файл хранится 30 дней и удаляется вместе с планировкой."
        >
          <Stack gap="sm">
            <Form method="post" encType="multipart/form-data">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="upload" />
                <TextInput
                  name="title"
                  label="Название объекта"
                  placeholder="Например: Квартира на Ленина"
                  maxLength={120}
                  size="sm"
                />
                <FileInput
                  name="file"
                  label="Файл планировки"
                  placeholder="Выберите фото или PDF"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                  required
                  data-testid="floor-plan-file"
                  size="sm"
                />
                <Group gap="sm" wrap="wrap">
                  <Button type="submit" loading={uploading} size="sm">
                    Загрузить и ввести комнаты
                  </Button>
                  <Text size="xs" c="dimmed">
                    Можно начать и без файла — комнаты вводятся вручную.
                  </Text>
                </Group>
              </Stack>
            </Form>
            <Form method="post">
              <input type="hidden" name="intent" value="create" />
              <Button
                type="submit"
                variant="default"
                loading={creating}
                size="sm"
              >
                Начать без файла
              </Button>
            </Form>
          </Stack>
        </DataPanel>

        <DataPanel
          title="Мои планировки"
          description="Откройте планировку, чтобы ввести комнаты и собрать черновик сметы."
        >
          {loaderData.plans.length === 0 ? (
            <EmptyState
              icon={<IconHome size={22} stroke={1.75} />}
              title="Пока нет ни одной планировки"
              description="Загрузите файл или начните с ручного ввода комнат."
            />
          ) : (
            <Stack gap={0}>
              {loaderData.plans.map((plan, index) => (
                <Box key={plan.id}>
                  {index === 0 ? null : <Divider />}
                  <Group
                    justify="space-between"
                    align="center"
                    wrap="wrap"
                    gap="sm"
                    py="sm"
                  >
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Text
                        fw={600}
                        size="sm"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {plan.title}
                      </Text>
                      <Text size="xs" c="dimmed">
                        Создана {formatRuDate(plan.createdAt)} ·{" "}
                        {plan.fileName ?? "ручной ввод"}
                      </Text>
                    </Stack>
                    <Button
                      component={Link}
                      to={"/floor-plans/" + plan.id}
                      variant="default"
                      size="compact-sm"
                    >
                      Открыть
                    </Button>
                  </Group>
                </Box>
              ))}
            </Stack>
          )}
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
