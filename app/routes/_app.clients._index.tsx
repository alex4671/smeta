import {
  Alert,
  Anchor,
  Box,
  Button,
  Divider,
  Group,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import IconSearchOff from "@tabler/icons-react/icons/IconSearchOff";
import IconUsers from "@tabler/icons-react/icons/IconUsers";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.clients._index";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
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
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Клиенты"
          description="История смет, долг и следующее действие по каждому заказчику."
          actions={
            <>
              <Button component={Link} to="/objects" variant="default">
                Объекты
              </Button>
              <Button component={Link} to="/estimates" variant="default">
                К сметам
              </Button>
            </>
          }
        />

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
          <Alert color="yellow" title="Похожие имена" variant="light">
            Есть карточки с одинаковыми именами:{" "}
            {duplicates
              .map((group) => group.name + " (" + group.count + ")")
              .join(", ")}
            . Проверьте, не дубликаты ли это — автоматически они не
            объединяются.
          </Alert>
        ) : null}

        <DataPanel
          title="Фильтры"
          description="Поиск по имени или телефону — запрос остаётся в адресе страницы."
        >
          <Form method="get" action="/clients" key={search}>
            <Group gap="sm" align="flex-end" wrap="wrap">
              <TextInput
                label="Поиск"
                name="q"
                size="sm"
                defaultValue={search}
                placeholder="Имя или телефон"
                style={{ flex: 1, minWidth: 220 }}
              />
              <Button type="submit" variant="default" size="sm">
                Показать
              </Button>
              <Button component={Link} to="/clients" variant="subtle" size="sm">
                Сбросить
              </Button>
            </Group>
          </Form>
        </DataPanel>

        <DataPanel title="Новый клиент">
          <Form method="post">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="create" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Имя клиента"
                  name="name"
                  size="sm"
                  required
                  placeholder="Имя или организация"
                />
                <TextInput
                  label="Телефон"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  size="sm"
                  placeholder="+7 900 000-00-00"
                />
              </SimpleGrid>
              <Textarea
                label="Следующее действие"
                name="nextAction"
                size="sm"
                autosize
                minRows={1}
                maxRows={3}
                placeholder="Позвонить, отправить смету, встретиться"
              />
              <Button
                type="submit"
                size="sm"
                style={{ alignSelf: "flex-start" }}
              >
                Создать клиента
              </Button>
            </Stack>
          </Form>
        </DataPanel>

        {clients.length > 0 ? (
          <DataPanel
            title="Список"
            description="Откройте карточку клиента, чтобы изменить данные и увидеть историю смет."
          >
            <Stack gap={0}>
              {clients.map((entry, index) => (
                <Box key={entry.id} data-testid="client-card">
                  {index === 0 ? null : <Divider />}
                  <Group
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="md"
                    py="sm"
                  >
                    <Stack gap={3} style={{ minWidth: 0, flex: "1 1 260px" }}>
                      <Group gap="sm" wrap="wrap" align="center">
                        <Anchor
                          component={Link}
                          to={"/clients/" + entry.id}
                          fw={600}
                          size="sm"
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {entry.name}
                        </Anchor>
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
                    <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                      {entry.debtLabel}
                    </Text>
                  </Group>
                </Box>
              ))}
            </Stack>
          </DataPanel>
        ) : search ? (
          <EmptyState
            icon={<IconSearchOff size={22} stroke={1.75} />}
            title="Ничего не найдено"
            description="Измените запрос или сбросьте поиск."
            actions={
              <Button
                component={Link}
                to="/clients"
                variant="default"
                size="sm"
              >
                Сбросить поиск
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<IconUsers size={22} stroke={1.75} />}
            title="Пока нет клиентов"
            description="Создайте клиента здесь или прямо в смете — карточка появится в этом списке."
          />
        )}
      </PageGrid>
    </PageShell>
  );
}
