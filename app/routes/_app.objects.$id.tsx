import {
  Anchor,
  Button,
  Container,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.objects.$id";
import { EstimateStatusBadge } from "../components/estimate/EstimateStatusBadge";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import { parseObjectInput } from "../lib/clients/clients";
import {
  getObjectCard,
  listClientOptions,
  deleteObject,
  updateObject,
} from "../lib/clients/clients.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: (loaderData?.object.name ?? "Объект") + " – Смета" },
    { name: "description", content: "Карточка объекта: адрес, клиент и сметы" },
  ];
}

function notFound(): never {
  throw new Response("Объект не найден", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const [card, clients] = await Promise.all([
    getObjectCard(user.id, params.id),
    listClientOptions(user.id),
  ]);

  if (!card) notFound();

  return {
    object: {
      id: card.id,
      name: card.name,
      address: card.address,
      note: card.note,
      clientId: card.clientId,
      clientName: card.clientName,
      estimateCount: card.estimateCount,
      openCount: card.openCount,
      debtLabel: formatRub(card.debtMinor),
      lastEstimateLabel: card.lastEstimateAt
        ? formatRuDate(card.lastEstimateAt)
        : null,
    },
    client: card.client,
    clients,
    estimates: card.estimates.map((entry) => ({
      ...entry,
      totalLabel: formatRub(entry.totalMinor),
      dateLabel: formatRuDate(entry.createdAt),
    })),
  };
}

const intentSchema = z.enum(["update", "delete"]);

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "delete") {
    if (!(await deleteObject(user.id, params.id))) notFound();

    throw redirect("/objects");
  }

  const parsed = parseObjectInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const updated = await updateObject(user.id, params.id, parsed.value);

  if (!updated.ok) notFound();

  return data({ ok: "Карточка объекта сохранена." });
}

export default function ObjectCard({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { object, client, clients, estimates } = loaderData;

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {object.name}
            </Title>
            <Text c="dimmed" size="sm">
              {object.address ?? "Адрес не указан"}
              {" · смет: " + object.estimateCount}
              {object.openCount > 0 ? " · открытых: " + object.openCount : ""}
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/objects"
              variant="default"
              style={{ minHeight: 44 }}
            >
              К объектам
            </Button>
            <Button
              component={Link}
              to="/estimates"
              variant="default"
              style={{ minHeight: 44 }}
            >
              К сметам
            </Button>
          </Group>
        </Group>

        {actionData && "ok" in actionData ? (
          <Notification
            type="success"
            message={actionData.ok}
            resetKey={actionData}
          />
        ) : null}
        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                Адрес
              </Text>
              <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                {object.address ?? "Не указан"}
              </Text>
            </Stack>
          </Paper>
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                Клиент
              </Text>
              {client ? (
                <Anchor component={Link} to={"/clients/" + client.id} fw={600}>
                  {client.name}
                </Anchor>
              ) : (
                <Text c="dimmed">Не указан</Text>
              )}
            </Stack>
          </Paper>
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                Долг по открытым сметам
              </Text>
              <Text fw={700} size="xl" data-testid="object-debt">
                {object.debtLabel}
              </Text>
              <Text size="xs" c="dimmed">
                С учётом записанных платежей.
              </Text>
            </Stack>
          </Paper>
        </SimpleGrid>

        <Paper withBorder p="md" radius="md">
          <Form method="post">
            <Stack gap="md">
              <Title order={2} size="h5">
                Карточка объекта
              </Title>
              <input type="hidden" name="intent" value="update" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <TextInput
                  label="Название объекта"
                  name="name"
                  defaultValue={object.name}
                  required
                  styles={{ input: { minHeight: 44 } }}
                />
                <TextInput
                  label="Адрес"
                  name="address"
                  defaultValue={object.address ?? ""}
                  styles={{ input: { minHeight: 44 } }}
                />
                <NativeSelect
                  label="Клиент объекта"
                  name="clientId"
                  defaultValue={object.clientId ?? ""}
                  styles={{ input: { minHeight: 44 } }}
                  data={[
                    { value: "", label: "Без клиента" },
                    ...clients.map((entry) => ({
                      value: entry.id,
                      label: entry.phone
                        ? entry.name + " · " + entry.phone
                        : entry.name,
                    })),
                  ]}
                />
              </SimpleGrid>
              <Textarea
                label="Заметка"
                name="note"
                defaultValue={object.note}
                autosize
                minRows={2}
                maxRows={6}
                styles={{ input: { minHeight: 44 } }}
              />
              <Button
                type="submit"
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Сохранить карточку
              </Button>
            </Stack>
          </Form>
        </Paper>

        <Stack gap="sm">
          <Title order={2} size="h4">
            Сметы по объекту
          </Title>
          {estimates.length === 0 ? (
            <Paper withBorder p="xl" radius="md">
              <Text size="sm" c="dimmed">
                Смет на этом объекте пока нет. Выберите объект в реквизитах
                сметы, чтобы он появился здесь.
              </Text>
            </Paper>
          ) : (
            estimates.map((entry) => (
              <Paper
                key={entry.id}
                withBorder
                p="md"
                radius="md"
                data-testid="object-estimate"
              >
                <Group
                  justify="space-between"
                  gap="sm"
                  wrap="wrap"
                  align="flex-start"
                >
                  <Stack gap={3} style={{ minWidth: 0 }}>
                    <Group gap="sm" wrap="wrap">
                      <Anchor
                        component={Link}
                        to={"/estimates/" + entry.id}
                        fw={600}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {entry.title}
                      </Anchor>
                      <EstimateStatusBadge status={entry.status} />
                    </Group>
                    <Text size="xs" c="dimmed">
                      {entry.number ? "№ " + entry.number + " · " : ""}
                      {entry.dateLabel}
                    </Text>
                  </Stack>
                  <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                    {entry.totalLabel}
                  </Text>
                </Group>
              </Paper>
            ))
          )}
        </Stack>
        <Form
          method="post"
          onSubmit={(event) => {
            if (
              !window.confirm(
                "Удалить объект? Сметы сохранят адрес, но связь с карточкой пропадёт.",
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          <input type="hidden" name="intent" value="delete" />
          <Button type="submit" variant="light" color="red">
            Удалить объект
          </Button>
        </Form>
      </Stack>
    </Container>
  );
}
