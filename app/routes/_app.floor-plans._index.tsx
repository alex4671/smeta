import {
  Alert,
  Button,
  Container,
  FileInput,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.floor-plans._index";
import { Notification } from "../components/Notification";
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
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Планировка по фото
            </Title>
            <Text c="dimmed" size="sm">
              Загрузите фото или PDF как справочник и введите комнаты, площади и
              проёмы. Из подтверждённых комнат соберём черновик сметы по вашему
              прайсу.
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

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h5">
                Загрузить файл планировки
              </Title>
              <Text size="sm" c="dimmed">
                JPG, PNG, WEBP или PDF до 10 МБ. Файл хранится 30 дней и
                удаляется вместе с планировкой.
              </Text>
            </Stack>
            <Form method="post" encType="multipart/form-data">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="upload" />
                <TextInput
                  name="title"
                  label="Название объекта"
                  placeholder="Например: Квартира на Ленина"
                  maxLength={120}
                />
                <FileInput
                  name="file"
                  label="Файл планировки"
                  placeholder="Выберите фото или PDF"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                  required
                  data-testid="floor-plan-file"
                />
                <Group gap="sm" wrap="wrap">
                  <Button
                    type="submit"
                    loading={uploading}
                    style={{ minHeight: 44 }}
                  >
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
                style={{ minHeight: 44 }}
              >
                Начать без файла
              </Button>
            </Form>
          </Stack>
        </Paper>

        <Stack gap="sm">
          <Title order={2} size="h5">
            Мои планировки
          </Title>
          {loaderData.plans.length === 0 ? (
            <Text size="sm" c="dimmed">
              Пока нет ни одной планировки. Загрузите файл или начните с ручного
              ввода комнат.
            </Text>
          ) : (
            loaderData.plans.map((plan) => (
              <Paper key={plan.id} withBorder p="md" radius="md">
                <Group justify="space-between" align="center" wrap="wrap">
                  <Stack gap={2}>
                    <Text fw={600} style={{ overflowWrap: "anywhere" }}>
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
                    style={{ minHeight: 44 }}
                  >
                    Открыть
                  </Button>
                </Group>
              </Paper>
            ))
          )}
        </Stack>
      </Stack>
    </Container>
  );
}
