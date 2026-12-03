import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Container,
  FileInput,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import { useState } from "react";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.floor-plans.$id";
import { EstimatePaywall } from "../components/EstimatePaywall";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import {
  exceedsFloorPlanRequestLimit,
  floorPlanUnitKind,
  formatFloorPlanBytes,
  parseRoomsFromForm,
  type FloorPlanWork,
} from "../lib/floor-plan/floor-plan";
import {
  createEstimateFromFloorPlan,
  deleteFloorPlan,
  getFloorPlanForUser,
  getFloorPlanQuota,
  listFloorPlanWorks,
  readFloorPlanUpload,
  replaceFloorPlanFile,
  replaceFloorPlanRooms,
  runFloorPlanParse,
  type FloorPlanQuota,
} from "../lib/floor-plan/floor-plan.server";
import { formatQuantityMilli } from "../lib/utils/quantity";
import { formatRub } from "../lib/utils/money";
import { submissionPhase } from "../lib/utils/forms";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: (loaderData?.plan.title ?? "Планировка") + " – Смета" },
    {
      name: "description",
      content: "Комнаты, площади и проёмы для черновика сметы",
    },
  ];
}

function notFound(): never {
  throw new Response("Планировка не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const view = await getFloorPlanForUser(user.id, params.id);

  if (!view) notFound();

  const [works, quota] = await Promise.all([
    listFloorPlanWorks(user.id),
    getFloorPlanQuota(user.id),
  ]);

  return {
    plan: view.plan,
    rooms: view.rooms,
    works,
    quota,
    fileUrl: view.plan.storageKey
      ? "/floor-plans/" + view.plan.id + "/file"
      : null,
  };
}

const intentSchema = z.enum([
  "save-rooms",
  "upload",
  "parse",
  "delete",
  "create-estimate",
]);

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const plan = await getFloorPlanForUser(user.id, params.id);

  if (!plan) notFound();

  if (intent.data === "delete") {
    if (!(await deleteFloorPlan(user.id, params.id))) notFound();

    throw redirect("/floor-plans");
  }

  if (intent.data === "parse") {
    const result = await runFloorPlanParse(user.id, params.id);

    if (!result.ok) {
      if (result.reason === "not_found") notFound();

      return data(
        { error: result.message, quota: result.quota },
        { status: result.reason === "quota" ? 402 : 200 },
      );
    }

    return data({
      ok:
        "Из файла получено комнат: " +
        result.rooms +
        ". Проверьте размеры и поправьте их перед сметой.",
      quota: result.quota,
    });
  }

  if (intent.data === "upload") {
    if (exceedsFloorPlanRequestLimit(request)) {
      return data({ error: "Файл планировки больше 10 МБ." }, { status: 413 });
    }

    const file = await readFloorPlanUpload(formData);

    if (!file) {
      return data({ error: "Выберите файл планировки." }, { status: 400 });
    }

    const replaced = await replaceFloorPlanFile(user.id, params.id, file);

    if (!replaced.ok) {
      return data({ error: replaced.error }, { status: 400 });
    }

    return data({ ok: "Файл планировки обновлён." });
  }

  if (intent.data === "save-rooms") {
    const parsed = parseRoomsFromForm(formData);

    if (!parsed.ok) {
      return data({ error: parsed.error }, { status: 400 });
    }

    if (!(await replaceFloorPlanRooms(user.id, params.id, parsed.rooms))) {
      notFound();
    }

    return data({
      ok:
        parsed.rooms.length === 0
          ? "Комнаты удалены."
          : "Комнаты сохранены: " + parsed.rooms.length + ".",
    });
  }

  const workIds = formData
    .getAll("workId")
    .filter((value): value is string => typeof value === "string");
  const created = await createEstimateFromFloorPlan(
    user.id,
    params.id,
    workIds,
  );

  if (created.ok) throw redirect("/estimates/" + created.estimateId);

  if (created.reason === "not_found") notFound();

  if (created.reason === "limit") {
    return data(
      {
        error: created.message,
        paywall: {
          limit: created.access?.limit ?? 0,
          used: created.access?.used ?? 0,
        },
      },
      { status: 402 },
    );
  }

  return data(
    {
      error: created.message,
      skippedWorks: created.skippedWorks ?? [],
    },
    { status: 400 },
  );
}

type RoomRow = {
  name: string;
  area: string;
  doors: string;
  windows: string;
  arches: string;
};

function blankRoom(): RoomRow {
  return { name: "", area: "", doors: "", windows: "", arches: "" };
}

function roomRowsFrom(
  rooms: Array<{
    name: string;
    areaMilli: number;
    doors: number;
    windows: number;
    arches: number;
  }>,
): RoomRow[] {
  return rooms.map((room) => ({
    name: room.name,
    area: formatQuantityMilli(room.areaMilli),
    doors: String(room.doors),
    windows: String(room.windows),
    arches: String(room.arches),
  }));
}

type ActionData = {
  ok?: string;
  error?: string;
  quota?: FloorPlanQuota;
  paywall?: { limit: number; used: number };
  skippedWorks?: string[];
};

function RoomsEditor({
  initial,
  path,
  saving,
}: {
  initial: RoomRow[];
  path: string;
  saving: boolean;
}) {
  const [rows, setRows] = useState<RoomRow[]>(
    initial.length > 0 ? initial : [blankRoom()],
  );

  function update(index: number, field: keyof RoomRow, value: string) {
    setRows((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, [field]: value } : row,
      ),
    );
  }

  function add() {
    setRows((current) => [...current, blankRoom()]);
  }

  function remove(index: number) {
    setRows((current) => {
      const next = current.filter((_, rowIndex) => rowIndex !== index);

      return next.length > 0 ? next : [blankRoom()];
    });
  }

  return (
    <Form method="post">
      <Stack gap="sm">
        <input type="hidden" name="intent" value="save-rooms" />
        <input type="hidden" name="roomCount" value={rows.length} />
        <Text size="sm" c="dimmed">
          Площадь в м², проёмы — целым числом. Пустая строка не сохраняется.
        </Text>
        {rows.map((row, index) => (
          <Paper
            key={index}
            withBorder
            p="md"
            radius="md"
            data-testid="floor-room-row"
          >
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 5 }} spacing="sm">
                <TextInput
                  label="Комната"
                  value={row.name}
                  onChange={(event) =>
                    update(index, "name", event.currentTarget.value)
                  }
                  name={"room-" + index + "-name"}
                  placeholder="Гостиная"
                  maxLength={80}
                  data-testid={"floor-room-name-" + index}
                />
                <TextInput
                  label="Площадь, м²"
                  value={row.area}
                  onChange={(event) =>
                    update(index, "area", event.currentTarget.value)
                  }
                  name={"room-" + index + "-area"}
                  inputMode="decimal"
                  placeholder="20,5"
                  data-testid={"floor-room-area-" + index}
                />
                <TextInput
                  label="Двери"
                  value={row.doors}
                  onChange={(event) =>
                    update(index, "doors", event.currentTarget.value)
                  }
                  name={"room-" + index + "-doors"}
                  inputMode="numeric"
                  placeholder="0"
                />
                <TextInput
                  label="Окна"
                  value={row.windows}
                  onChange={(event) =>
                    update(index, "windows", event.currentTarget.value)
                  }
                  name={"room-" + index + "-windows"}
                  inputMode="numeric"
                  placeholder="0"
                />
                <TextInput
                  label="Арки"
                  value={row.arches}
                  onChange={(event) =>
                    update(index, "arches", event.currentTarget.value)
                  }
                  name={"room-" + index + "-arches"}
                  inputMode="numeric"
                  placeholder="0"
                />
              </SimpleGrid>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="subtle"
                  color="red"
                  onClick={() => remove(index)}
                  style={{ minHeight: 44 }}
                >
                  Удалить комнату
                </Button>
              </Group>
            </Stack>
          </Paper>
        ))}
        <Group gap="sm" wrap="wrap">
          <Button
            type="button"
            variant="default"
            onClick={add}
            style={{ minHeight: 44 }}
          >
            Добавить комнату
          </Button>
          <Button type="submit" loading={saving} style={{ minHeight: 44 }}>
            Сохранить комнаты
          </Button>
          <Text size="xs" c="dimmed">
            Сохранение обновляет комнаты этой планировки целиком.
          </Text>
        </Group>
        <input type="hidden" name="path" value={path} />
      </Stack>
    </Form>
  );
}

function WorkPicker({
  works,
  rooms,
  creating,
}: {
  works: FloorPlanWork[];
  rooms: Array<{ doors: number; windows: number; arches: number }>;
  creating: boolean;
}) {
  const openings = rooms.reduce(
    (total, room) => total + room.doors + room.windows + room.arches,
    0,
  );

  return (
    <Form method="post">
      <Stack gap="sm">
        <input type="hidden" name="intent" value="create-estimate" />
        <Text size="sm" c="dimmed">
          Работа с единицей «м²» умножается на площадь каждой комнаты, работа с
          единицей «шт.» — на число её проёмов (двери + окна + арки). Цены
          берутся из прайса.
        </Text>
        {works.length === 0 ? (
          <Text size="sm">
            В прайсе пока нет работ.{" "}
            <Link to="/price-list/new">Добавьте работу</Link>, затем вернитесь.
          </Text>
        ) : (
          <Stack gap="xs">
            {works.map((work) => {
              const kind = floorPlanUnitKind(work.unit);
              const unavailable =
                kind === null || (kind === "piece" && openings === 0);

              return (
                <Checkbox
                  key={work.id}
                  name="workId"
                  value={work.id}
                  disabled={unavailable}
                  label={
                    <Group gap="xs" wrap="wrap">
                      <Text size="sm" fw={500}>
                        {work.name}
                      </Text>
                      <Badge variant="light">{work.unit}</Badge>
                      <Text size="xs" c="dimmed">
                        {formatRub(work.priceMinor)}
                      </Text>
                      <Badge
                        variant="outline"
                        color={unavailable ? "gray" : "blue"}
                      >
                        {kind === "area"
                          ? "× площадь"
                          : kind === "piece"
                            ? "× проёмы"
                            : "единица не связана"}
                      </Badge>
                      {kind === "piece" && openings === 0 ? (
                        <Text size="xs" c="dimmed">
                          нет проёмов
                        </Text>
                      ) : null}
                    </Group>
                  }
                  data-testid={"floor-work-" + work.id}
                />
              );
            })}
          </Stack>
        )}
        <Group gap="sm" wrap="wrap">
          <Button
            type="submit"
            loading={creating}
            disabled={works.length === 0}
            style={{ minHeight: 44 }}
          >
            Создать черновик сметы
          </Button>
          <Text size="xs" c="dimmed">
            Смета сохранится как черновик. Заказчику ничего не уйдёт.
          </Text>
        </Group>
      </Stack>
    </Form>
  );
}

export default function FloorPlanDetail({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const payload = (actionData as ActionData | undefined) ?? undefined;
  const quota = payload?.quota ?? loaderData.quota;
  const navigation = useNavigation();
  const path = "/floor-plans/" + loaderData.plan.id;
  const savingRooms =
    submissionPhase(navigation, { path, intent: "save-rooms" }).phase ===
    "submitting";
  const uploading =
    submissionPhase(navigation, { path, intent: "upload" }).phase ===
    "submitting";
  const parsing =
    submissionPhase(navigation, { path, intent: "parse" }).phase ===
    "submitting";
  const creating =
    submissionPhase(navigation, { path, intent: "create-estimate" }).phase ===
    "submitting";
  const initialRooms = roomRowsFrom(loaderData.rooms);
  const totalAreaMilli = loaderData.rooms.reduce(
    (total, room) => total + room.areaMilli,
    0,
  );
  const totalOpenings = loaderData.rooms.reduce(
    (total, room) => total + room.doors + room.windows + room.arches,
    0,
  );

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {loaderData.plan.title}
            </Title>
            <Text c="dimmed" size="sm">
              Проверьте комнаты и проёмы, затем соберите черновик сметы из работ
              своего прайса.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/floor-plans"
              variant="default"
              leftSection={<IconArrowLeft size={18} stroke={2} />}
              style={{ minHeight: 44 }}
            >
              К планировкам
            </Button>
            <Form
              method="post"
              onSubmit={(event) => {
                if (
                  !window.confirm(
                    "Удалить планировку и загруженный файл? Это действие необратимо.",
                  )
                ) {
                  event.preventDefault();
                }
              }}
            >
              <input type="hidden" name="intent" value="delete" />
              <Button
                type="submit"
                variant="subtle"
                color="red"
                style={{ minHeight: 44 }}
              >
                Удалить
              </Button>
            </Form>
          </Group>
        </Group>

        <Alert color="yellow" title="Черновик, проверьте размеры">
          Площади и проёмы вводятся вручную или приходят из провайдера как
          черновик. Перепроверьте их по планировке: смета создаётся черновиком и
          никогда не отправляется заказчику сама.
        </Alert>

        {payload?.ok ? (
          <Notification
            type="success"
            message={payload.ok}
            resetKey={payload}
          />
        ) : null}
        {payload?.error ? (
          <Notification
            type="error"
            message={payload.error}
            resetKey={payload}
          />
        ) : null}
        {payload?.paywall ? (
          <EstimatePaywall
            limit={payload.paywall.limit}
            used={payload.paywall.used}
          />
        ) : null}
        {payload?.skippedWorks && payload.skippedWorks.length > 0 ? (
          <Text size="sm" c="dimmed">
            Не использованы единицы, не связанные с площадью или проёмами:{" "}
            {payload.skippedWorks.join(", ")}.
          </Text>
        ) : null}

        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            <Group justify="space-between" align="flex-start" wrap="wrap">
              <Stack gap={2}>
                <Title order={2} size="h5">
                  Файл планировки
                </Title>
                <Text size="sm" c="dimmed">
                  {loaderData.plan.fileName
                    ? loaderData.plan.fileName +
                      " · " +
                      formatFloorPlanBytes(loaderData.plan.sizeBytes)
                    : "Файл не загружен — комнаты можно ввести вручную."}
                </Text>
              </Stack>
              {loaderData.fileUrl ? (
                <Button
                  component="a"
                  href={loaderData.fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  variant="default"
                  style={{ minHeight: 44 }}
                >
                  Открыть файл
                </Button>
              ) : null}
            </Group>

            <Form method="post" encType="multipart/form-data">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="upload" />
                <FileInput
                  name="file"
                  label={
                    loaderData.plan.storageKey
                      ? "Заменить файл"
                      : "Загрузить файл"
                  }
                  placeholder="JPG, PNG, WEBP или PDF"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                  required
                />
                <Group gap="sm" wrap="wrap">
                  <Button
                    type="submit"
                    variant="default"
                    loading={uploading}
                    style={{ minHeight: 44 }}
                  >
                    Сохранить файл
                  </Button>
                  <Text size="xs" c="dimmed">
                    Файл хранится 30 дней и удаляется вместе с планировкой.
                  </Text>
                </Group>
              </Stack>
            </Form>

            <Group gap="sm" wrap="wrap" align="center">
              <Form method="post">
                <input type="hidden" name="intent" value="parse" />
                <Button
                  type="submit"
                  variant="light"
                  loading={parsing}
                  disabled={!loaderData.fileUrl || quota.remaining <= 0}
                  style={{ minHeight: 44 }}
                >
                  Попробовать распознать
                </Button>
              </Form>
              <Text size="xs" c="dimmed" data-testid="floor-plan-quota">
                Распознаваний в этом месяце: {quota.used} из {quota.limit}.
                Ручной ввод не ограничен.
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              Провайдер честно сообщает, если не умеет читать изображение: тогда
              кнопка оставит вас на этой странице с формой комнат, а не уведёт в
              тупик.
            </Text>
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Group justify="space-between" align="flex-start" wrap="wrap">
              <Stack gap={2}>
                <Title order={2} size="h5">
                  Комнаты, площади и проёмы
                </Title>
                <Text size="sm" c="dimmed">
                  Комнат: {loaderData.rooms.length} · площадь{" "}
                  {formatQuantityMilli(totalAreaMilli)} м² · проёмов{" "}
                  {totalOpenings}
                </Text>
              </Stack>
            </Group>
            <RoomsEditor
              key={JSON.stringify(initialRooms)}
              initial={initialRooms}
              path={path}
              saving={savingRooms}
            />
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h5">
                Работы по комнатам
              </Title>
              <Text size="sm" c="dimmed">
                Отметьте работы, которые нужно посчитать в каждой комнате.
              </Text>
            </Stack>
            <WorkPicker
              works={loaderData.works}
              rooms={loaderData.rooms}
              creating={creating}
            />
          </Stack>
        </Paper>
      </Stack>
    </Container>
  );
}
