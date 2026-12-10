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
import { data, Form, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.clients.$id";
import { EstimateStatusBadge } from "../components/estimate/EstimateStatusBadge";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import { parseClientInput } from "../lib/clients/clients";
import {
  deleteClient,
  getClientCard,
  updateClient,
} from "../lib/clients/clients.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: (loaderData?.client.name ?? "Клиент") + " – Смета" },
    { name: "description", content: "Карточка клиента: сметы, долг и заметки" },
  ];
}

function notFound(): never {
  throw new Response("Клиент не найден", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const card = await getClientCard(user.id, params.id);

  if (!card) notFound();

  return {
    client: {
      id: card.id,
      name: card.name,
      phone: card.phone,
      note: card.note,
      nextAction: card.nextAction,
      estimateCount: card.estimateCount,
      openCount: card.openCount,
      debtLabel: formatRub(card.debtMinor),
      lastEstimateLabel: card.lastEstimateAt
        ? formatRuDate(card.lastEstimateAt)
        : null,
    },
    estimates: card.estimates.map((entry) => ({
      ...entry,
      totalLabel: formatRub(entry.totalMinor),
      dateLabel: formatRuDate(entry.createdAt),
    })),
    objects: card.objects,
    similar: card.similar,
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
    if (!(await deleteClient(user.id, params.id))) notFound();

    throw redirect("/clients");
  }

  const parsed = parseClientInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const updated = await updateClient(user.id, params.id, parsed.value);

  if (!updated.ok) notFound();

  return data({
    ok: "Карточка сохранена.",
    warning: updated.duplicate
      ? "Клиент с таким именем уже есть. Дубликаты не объединяются автоматически — проверьте карточки вручную."
      : null,
  });
}

export default function ClientCard({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { client, estimates, objects, similar } = loaderData;

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {client.name}
            </Title>
            <Text c="dimmed" size="sm">
              Смет: {client.estimateCount}
              {client.openCount > 0 ? " · открытых: " + client.openCount : ""}
              {client.lastEstimateLabel
                ? " · последняя " + client.lastEstimateLabel
                : ""}
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/clients"
              variant="default"
              style={{ minHeight: 44 }}
            >
              К клиентам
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

        {similar.length > 0 ? (
          <Notification
            type="warning"
            title="Похожие клиенты"
            message={
              "С таким именем есть ещё карточки: " +
              similar.map((entry) => entry.name).join(", ") +
              ". Они не объединены автоматически — проверьте, не дубликат ли это."
            }
          />
        ) : null}

        <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                Долг по открытым сметам
              </Text>
              <Text fw={700} size="xl" data-testid="client-debt">
                {client.debtLabel}
              </Text>
              <Text size="xs" c="dimmed">
                Отправлена, просмотрена, согласована и в работе. Завершённые и
                архивные сметы не входят. Записанные платежи уменьшают долг.
              </Text>
            </Stack>
          </Paper>
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                Телефон
              </Text>
              {client.phone && /\d/u.test(client.phone) ? (
                <Anchor
                  href={"tel:" + client.phone.replace(/[^\d+]/gu, "")}
                  fw={600}
                  style={{ overflowWrap: "anywhere" }}
                >
                  {client.phone}
                </Anchor>
              ) : client.phone ? (
                <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                  {client.phone}
                </Text>
              ) : (
                <Text c="dimmed">Не указан</Text>
              )}
            </Stack>
          </Paper>
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                Следующее действие
              </Text>
              <Text style={{ overflowWrap: "anywhere" }}>
                {client.nextAction || "Не задано"}
              </Text>
            </Stack>
          </Paper>
        </SimpleGrid>

        <Paper withBorder p="md" radius="md">
          <Form method="post">
            <Stack gap="md">
              <Title order={2} size="h5">
                Карточка клиента
              </Title>
              <input type="hidden" name="intent" value="update" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <TextInput
                  label="Имя клиента"
                  name="name"
                  defaultValue={client.name}
                  required
                  styles={{ input: { minHeight: 44 } }}
                />
                <TextInput
                  label="Телефон"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  defaultValue={client.phone ?? ""}
                  styles={{ input: { minHeight: 44 } }}
                />
              </SimpleGrid>
              <Textarea
                label="Заметка"
                name="note"
                defaultValue={client.note}
                autosize
                minRows={2}
                maxRows={6}
                styles={{ input: { minHeight: 44 } }}
              />
              <TextInput
                label="Следующее действие"
                name="nextAction"
                defaultValue={client.nextAction}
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
            История смет
          </Title>
          {estimates.length === 0 ? (
            <Paper withBorder p="xl" radius="md">
              <Text size="sm" c="dimmed">
                У клиента пока нет смет. Создайте смету и выберите этого клиента
                в реквизитах документа.
              </Text>
            </Paper>
          ) : (
            estimates.map((entry) => (
              <Paper
                key={entry.id}
                withBorder
                p="md"
                radius="md"
                data-testid="client-estimate"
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
                      {entry.objectName ? " · " + entry.objectName : ""}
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

        {objects.length > 0 ? (
          <Stack gap="sm">
            <Title order={2} size="h4">
              Объекты клиента
            </Title>
            <Group gap="sm" wrap="wrap">
              {objects.map((entry) => (
                <Button
                  key={entry.id}
                  component={Link}
                  to={"/objects/" + entry.id}
                  variant="default"
                  style={{ minHeight: 44 }}
                >
                  {entry.name}
                </Button>
              ))}
            </Group>
          </Stack>
        ) : null}

        {client.note ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Text fw={600}>Заметка</Text>
              <Text
                style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
              >
                {client.note}
              </Text>
            </Stack>
          </Paper>
        ) : null}
        <Form
          method="post"
          onSubmit={(event) => {
            if (
              !window.confirm(
                "Удалить клиента? Сметы и объекты сохранят имя и телефон, но связь с карточкой пропадёт.",
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          <input type="hidden" name="intent" value="delete" />
          <Button type="submit" variant="light" color="red">
            Удалить клиента
          </Button>
        </Form>
      </Stack>
    </Container>
  );
}
