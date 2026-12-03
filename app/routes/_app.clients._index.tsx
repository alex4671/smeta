import {
  Anchor,
  Button,
  Container,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.clients._index";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import { duplicateNameGroups, parseClientInput } from "../lib/clients/clients";
import { createClient, listClients } from "../lib/clients/clients.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";

export function meta() {
  return [
    { title: "Клиенты – Смета" },
    { name: "description", content: "Клиенты, их сметы и долг" },
  ];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const search = (new URL(request.url).searchParams.get("q") ?? "").trim();
  const clients = await listClients(user.id, search);
  const duplicates = duplicateNameGroups(clients).map((group) => ({
    name: group[0]?.name ?? "",
    count: group.length,
    ids: group.map((row) => row.id),
  }));

  return {
    search,
    clients: clients.map((entry) => ({
      ...entry,
      debtLabel: formatRub(entry.debtMinor),
      lastEstimateLabel: entry.lastEstimateAt
        ? formatRuDate(entry.lastEstimateAt)
        : null,
    })),
    duplicates,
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

  const parsed = parseClientInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const created = await createClient(user.id, parsed.value);

  return data({
    ok: "Клиент создан.",
    warning: created.duplicate
      ? "Клиент с таким именем уже есть. Создана отдельная карточка — дубликаты не объединяются автоматически."
      : null,
  });
}

export default function Clients({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { clients, duplicates, search } = loaderData;

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Клиенты
            </Title>
            <Text c="dimmed" size="sm">
              История смет, долг и следующее действие по каждому заказчику.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/objects"
              variant="default"
              style={{ minHeight: 44 }}
            >
              Объекты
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
        {actionData && "warning" in actionData && actionData.warning ? (
          <Notification
            type="warning"
            message={actionData.warning}
            resetKey={actionData}
          />
        ) : null}

        {duplicates.length > 0 ? (
          <Notification
            type="warning"
            title="Похожие имена"
            message={
              "Есть карточки с одинаковыми именами: " +
              duplicates
                .map((group) => group.name + " (" + group.count + ")")
                .join(", ") +
              ". Проверьте, не дубликаты ли это. Автоматически они не объединяются."
            }
          />
        ) : null}

        <Paper withBorder p="md" radius="md">
          <Form method="get" key={search}>
            <Group gap="sm" align="flex-end" wrap="wrap">
              <TextInput
                label="Поиск"
                name="q"
                defaultValue={search}
                placeholder="Имя или телефон"
                style={{ flex: 1, minWidth: 220 }}
              />
              <Button type="submit" variant="default" style={{ minHeight: 44 }}>
                Показать
              </Button>
              <Button
                component={Link}
                to="/clients"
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
                Новый клиент
              </Title>
              <input type="hidden" name="intent" value="create" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <TextInput
                  label="Имя клиента"
                  name="name"
                  required
                  styles={{ input: { minHeight: 44 } }}
                  placeholder="Имя или организация"
                />
                <TextInput
                  label="Телефон"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  styles={{ input: { minHeight: 44 } }}
                  placeholder="+7 900 000-00-00"
                />
              </SimpleGrid>
              <Textarea
                label="Следующее действие"
                name="nextAction"
                autosize
                minRows={1}
                maxRows={3}
                styles={{ input: { minHeight: 44 } }}
                placeholder="Позвонить, отправить смету, встретиться"
              />
              <Button
                type="submit"
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Создать клиента
              </Button>
            </Stack>
          </Form>
        </Paper>

        {clients.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack gap="sm" align="flex-start">
              <Title order={2} size="h5">
                {search ? "Ничего не найдено" : "Пока нет клиентов"}
              </Title>
              <Text size="sm" c="dimmed">
                {search
                  ? "Измените запрос или сбросьте поиск."
                  : "Создайте клиента здесь или прямо в смете — карточка появится в этом списке."}
              </Text>
            </Stack>
          </Paper>
        ) : (
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            {clients.map((entry) => (
              <Paper
                key={entry.id}
                withBorder
                p="md"
                radius="md"
                data-testid="client-card"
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
                      to={"/clients/" + entry.id}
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
                    {entry.phone ?? "Телефон не указан"}
                  </Text>
                  <Text size="sm">
                    Смет: {entry.estimateCount}
                    {entry.openCount > 0
                      ? " · открытых: " + entry.openCount
                      : ""}
                  </Text>
                  {entry.nextAction ? (
                    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                      Следующее действие: {entry.nextAction}
                    </Text>
                  ) : null}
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
