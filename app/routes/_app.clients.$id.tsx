import {
  Anchor,
  Box,
  Button,
  Divider,
  Group,
  Menu,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import IconFileText from "@tabler/icons-react/icons/IconFileText";
import { data, Form, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.clients.$id";
import { EstimateStatusBadge } from "../components/estimate/EstimateStatusBadge";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageShell } from "../components/layout/PageShell";
import { PageTabs, usePageTabs } from "../components/layout/PageTabs";
import {
  SidebarActionRow,
  SidebarActions,
  SidebarOverflow,
  SidebarPanel,
  SidebarStats,
  SidebarTitleBlock,
} from "../components/layout/SidebarPanel";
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

const CLIENT_TABS = [
  { key: "overview", label: "Обзор" },
  { key: "edit", label: "Карточка" },
] as const;

type ClientTab = (typeof CLIENT_TABS)[number]["key"];

export default function ClientCard({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { client, estimates, objects, similar } = loaderData;
  const { tab, selectTab } = usePageTabs({
    tabs: CLIENT_TABS,
    defaultTab: "overview",
  });
  const activeTab: ClientTab = tab ?? "overview";

  const metaLine = [
    "Смет: " + client.estimateCount,
    client.openCount > 0 ? "открытых: " + client.openCount : null,
    client.lastEstimateLabel ? "последняя " + client.lastEstimateLabel : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  return (
    <PageShell>
      <PageGrid
        sidebar={
          <SidebarPanel>
            <SidebarTitleBlock title={client.name} meta={metaLine} />

            <Divider />

            <Stack gap={2}>
              <Text size="sm" c="dimmed">
                Долг по открытым сметам
              </Text>
              <Text
                fw={700}
                size="lg"
                data-testid="client-debt"
                style={{ overflowWrap: "anywhere" }}
              >
                {client.debtLabel}
              </Text>
              <Text size="xs" c="dimmed">
                Отправлена, просмотрена, согласована и в работе. Завершённые и
                архивные сметы не входят. Записанные платежи уменьшают долг.
              </Text>
            </Stack>

            <Divider />

            <SidebarStats
              items={[
                {
                  label: "Телефон",
                  value:
                    client.phone && /\d/u.test(client.phone) ? (
                      <Anchor
                        href={"tel:" + client.phone.replace(/[^\d+]/gu, "")}
                        fw={600}
                        size="sm"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {client.phone}
                      </Anchor>
                    ) : client.phone ? (
                      client.phone
                    ) : (
                      "Не указан"
                    ),
                },
                {
                  label: "Следующее действие",
                  value: client.nextAction || "Не задано",
                },
              ]}
            />

            <Divider />

            <SidebarActions>
              <Button component={Link} to="/estimates" size="sm" fullWidth>
                К сметам
              </Button>
              <SidebarActionRow>
                <Button
                  component={Link}
                  to="/clients"
                  size="xs"
                  variant="default"
                >
                  К клиентам
                </Button>
                <SidebarOverflow label="Действия с клиентом">
                  <Menu.Item component={Link} to="/objects">
                    Объекты
                  </Menu.Item>
                  <Menu.Item onClick={() => selectTab("edit")}>
                    Редактировать карточку
                  </Menu.Item>
                </SidebarOverflow>
              </SidebarActionRow>
            </SidebarActions>

            <Divider />

            <PageTabs
              tabs={CLIENT_TABS}
              active={activeTab}
              onSelect={selectTab}
              label="Разделы карточки клиента"
            />
          </SidebarPanel>
        }
      >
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

        {activeTab === "overview" ? (
          <>
            {estimates.length > 0 ? (
              <DataPanel
                title="История смет"
                description="Сметы, привязанные к карточке клиента."
              >
                <Stack gap={0}>
                  {estimates.map((entry, index) => (
                    <Box key={entry.id} data-testid="client-estimate">
                      {index === 0 ? null : <Divider />}
                      <Group
                        justify="space-between"
                        align="flex-start"
                        wrap="wrap"
                        gap="md"
                        py="sm"
                      >
                        <Stack
                          gap={3}
                          style={{ minWidth: 0, flex: "1 1 240px" }}
                        >
                          <Group gap="sm" wrap="wrap" align="center">
                            <Anchor
                              component={Link}
                              to={"/estimates/" + entry.id}
                              fw={600}
                              size="sm"
                              style={{ overflowWrap: "anywhere" }}
                            >
                              {entry.title}
                            </Anchor>
                            <EstimateStatusBadge status={entry.status} />
                          </Group>
                          <Text
                            size="xs"
                            c="dimmed"
                            style={{ overflowWrap: "anywhere" }}
                          >
                            {entry.number ? "№ " + entry.number + " · " : ""}
                            {entry.dateLabel}
                            {entry.objectName ? " · " + entry.objectName : ""}
                          </Text>
                        </Stack>
                        <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                          {entry.totalLabel}
                        </Text>
                      </Group>
                    </Box>
                  ))}
                </Stack>
              </DataPanel>
            ) : (
              <EmptyState
                icon={<IconFileText size={22} stroke={1.75} />}
                title="У клиента пока нет смет"
                description="Создайте смету и выберите этого клиента в реквизитах документа."
              />
            )}

            {objects.length > 0 ? (
              <DataPanel title="Объекты клиента">
                <Group gap="sm" wrap="wrap">
                  {objects.map((entry) => (
                    <Button
                      key={entry.id}
                      component={Link}
                      to={"/objects/" + entry.id}
                      variant="default"
                      size="sm"
                    >
                      {entry.name}
                    </Button>
                  ))}
                </Group>
              </DataPanel>
            ) : null}

            {client.note ? (
              <DataPanel title="Заметка">
                <Text
                  size="sm"
                  style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                >
                  {client.note}
                </Text>
              </DataPanel>
            ) : null}
          </>
        ) : (
          <>
            <DataPanel title="Карточка клиента">
              <Form method="post">
                <Stack gap="sm">
                  <input type="hidden" name="intent" value="update" />
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                    <TextInput
                      label="Имя клиента"
                      name="name"
                      size="sm"
                      defaultValue={client.name}
                      required
                    />
                    <TextInput
                      label="Телефон"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      size="sm"
                      defaultValue={client.phone ?? ""}
                    />
                  </SimpleGrid>
                  <Textarea
                    label="Заметка"
                    name="note"
                    size="sm"
                    defaultValue={client.note}
                    autosize
                    minRows={2}
                    maxRows={6}
                  />
                  <TextInput
                    label="Следующее действие"
                    name="nextAction"
                    size="sm"
                    defaultValue={client.nextAction}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    style={{ alignSelf: "flex-start" }}
                  >
                    Сохранить карточку
                  </Button>
                </Stack>
              </Form>
            </DataPanel>

            <DataPanel
              title="Удаление"
              description="Сметы и объекты сохранят имя и телефон, но связь с карточкой пропадёт."
            >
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
                <Button type="submit" variant="light" color="red" size="sm">
                  Удалить клиента
                </Button>
              </Form>
            </DataPanel>
          </>
        )}
      </PageGrid>
    </PageShell>
  );
}
