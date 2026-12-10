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
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.objects._index";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import { parseObjectInput } from "../lib/clients/clients";
import {
  createObject,
  listClientOptions,
  listObjects,
} from "../lib/clients/clients.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";

export function meta() {
  return [
    { title: "Объекты – Смета" },
    { name: "description", content: "Объекты, их адреса и связанные сметы" },
  ];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const search = (new URL(request.url).searchParams.get("q") ?? "").trim();
  const [objects, clients] = await Promise.all([
    listObjects(user.id, search),
    listClientOptions(user.id),
  ]);

  return {
    search,
    objects: objects.map((entry) => ({
      ...entry,
      debtLabel: formatRub(entry.debtMinor),
      lastEstimateLabel: entry.lastEstimateAt
        ? formatRuDate(entry.lastEstimateAt)
        : null,
    })),
    clients,
  };
}

const intentSchema = z.enum(["create"]);

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const parsed = parseObjectInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const created = await createObject(user.id, parsed.value);

  if (!created.ok) {
    throw new Response("Клиент не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  return data({ ok: "Объект создан." });
}

export default function Objects({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { objects, clients, search } = loaderData;

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Объекты
            </Title>
            <Text c="dimmed" size="sm">
              Адреса, клиенты и все сметы по каждому объекту.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/clients"
              variant="default"
              style={{ minHeight: 44 }}
            >
              Клиенты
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

        <Paper withBorder p="md" radius="md">
          <Form method="get" action="/objects" key={search}>
            <Group gap="sm" align="flex-end" wrap="wrap">
              <TextInput
                label="Поиск"
                name="q"
                defaultValue={search}
                placeholder="Название или адрес"
                style={{ flex: 1, minWidth: 220 }}
              />
              <Button type="submit" variant="default" style={{ minHeight: 44 }}>
                Показать
              </Button>
              <Button
                component={Link}
                to="/objects"
                variant="subtle"
                style={{ minHeight: 44 }}
              >
                Сбросить
              </Button>
            </Group>
          </Form>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Form method="post">
            <Stack gap="md">
              <Title order={2} size="h5">
                Новый объект
              </Title>
              <input type="hidden" name="intent" value="create" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <TextInput
                  label="Название объекта"
                  name="name"
                  required
                  styles={{ input: { minHeight: 44 } }}
                  placeholder="Квартира, офис, дом"
                />
                <TextInput
                  label="Адрес"
                  name="address"
                  styles={{ input: { minHeight: 44 } }}
                  placeholder="Улица, дом, квартира"
                />
                <NativeSelect
                  label="Клиент объекта"
                  name="clientId"
                  styles={{ input: { minHeight: 44 } }}
                  data={[
                    { value: "", label: "Без клиента" },
                    ...clients.map((entry) => ({
                      value: entry.id,
                      label: entry.name,
                    })),
                  ]}
                />
              </SimpleGrid>
              <Button
                type="submit"
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Создать объект
              </Button>
            </Stack>
          </Form>
        </Paper>

        {objects.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack gap="sm" align="flex-start">
              <Title order={2} size="h5">
                {search ? "Ничего не найдено" : "Пока нет объектов"}
              </Title>
              <Text size="sm" c="dimmed">
                {search
                  ? "Измените запрос или сбросьте поиск."
                  : "Создайте объект здесь или прямо в смете — он появится в этом списке."}
              </Text>
            </Stack>
          </Paper>
        ) : (
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            {objects.map((entry) => (
              <Paper
                key={entry.id}
                withBorder
                p="md"
                radius="md"
                data-testid="object-card"
              >
                <Stack gap="xs">
                  <Group
                    justify="space-between"
                    gap="sm"
                    wrap="wrap"
                    align="flex-start"
                  >
                    <Anchor
                      component={Link}
                      to={"/objects/" + entry.id}
                      fw={600}
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {entry.name}
                    </Anchor>
                    <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                      {entry.debtLabel}
                    </Text>
                  </Group>
                  <Text
                    size="sm"
                    c="dimmed"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {entry.address ?? "Адрес не указан"}
                  </Text>
                  <Text size="sm">
                    Клиент: {entry.clientName ?? "не указан"}
                  </Text>
                  <Text size="sm">
                    Смет: {entry.estimateCount}
                    {entry.openCount > 0
                      ? " · открытых: " + entry.openCount
                      : ""}
                  </Text>
                  {entry.lastEstimateLabel ? (
                    <Text size="xs" c="dimmed">
                      Последняя смета: {entry.lastEstimateLabel}
                    </Text>
                  ) : null}
                </Stack>
              </Paper>
            ))}
          </SimpleGrid>
        )}
      </Stack>
    </Container>
  );
}
