import {
  Anchor,
  Box,
  Button,
  Divider,
  Group,
  Menu,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import IconFileText from "@tabler/icons-react/icons/IconFileText";
import { data, Form, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.objects.$id";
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

const OBJECT_TABS = [
  { key: "overview", label: "Обзор" },
  { key: "edit", label: "Карточка" },
] as const;

type ObjectTab = (typeof OBJECT_TABS)[number]["key"];

export default function ObjectCard({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { object, client, clients, estimates } = loaderData;
  const { tab, selectTab } = usePageTabs({
    tabs: OBJECT_TABS,
    defaultTab: "overview",
  });
  const activeTab: ObjectTab = tab ?? "overview";

  const metaLine = [
    "Смет: " + object.estimateCount,
    object.openCount > 0 ? "открытых: " + object.openCount : null,
    object.lastEstimateLabel ? "последняя " + object.lastEstimateLabel : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  return (
    <PageShell>
      <PageGrid
        sidebar={
          <SidebarPanel>
            <SidebarTitleBlock title={object.name} meta={metaLine} />

            <Divider />

            <Stack gap={2}>
              <Text size="sm" c="dimmed">
                Долг по открытым сметам
              </Text>
              <Text
                fw={700}
                size="lg"
                data-testid="object-debt"
                style={{ overflowWrap: "anywhere" }}
              >
                {object.debtLabel}
              </Text>
              <Text size="xs" c="dimmed">
                С учётом записанных платежей.
              </Text>
            </Stack>

            <Divider />

            <SidebarStats
              items={[
                {
                  label: "Адрес",
                  value: object.address ?? "Не указан",
                },
                {
                  label: "Клиент",
                  value: client ? (
                    <Anchor
                      component={Link}
                      to={"/clients/" + client.id}
                      fw={600}
                      size="sm"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {client.name}
                    </Anchor>
                  ) : (
                    "Не указан"
                  ),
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
                  to="/objects"
                  size="xs"
                  variant="default"
                >
                  К объектам
                </Button>
                <SidebarOverflow label="Действия с объектом">
                  <Menu.Item component={Link} to="/clients">
                    Клиенты
                  </Menu.Item>
                  <Menu.Item onClick={() => selectTab("edit")}>
                    Редактировать карточку
                  </Menu.Item>
                </SidebarOverflow>
              </SidebarActionRow>
            </SidebarActions>

            <Divider />

            <PageTabs
              tabs={OBJECT_TABS}
              active={activeTab}
              onSelect={selectTab}
              label="Разделы карточки объекта"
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

        {activeTab === "overview" ? (
          estimates.length > 0 ? (
            <DataPanel
              title="Сметы по объекту"
              description="Сметы, привязанные к карточке объекта."
            >
              <Stack gap={0}>
                {estimates.map((entry, index) => (
                  <Box key={entry.id} data-testid="object-estimate">
                    {index === 0 ? null : <Divider />}
                    <Group
                      justify="space-between"
                      align="flex-start"
                      wrap="wrap"
                      gap="md"
                      py="sm"
                    >
                      <Stack gap={3} style={{ minWidth: 0, flex: "1 1 240px" }}>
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
              title="Смет на этом объекте пока нет"
              description="Выберите объект в реквизитах сметы, чтобы он появился здесь."
            />
          )
        ) : (
          <>
            <DataPanel title="Карточка объекта">
              <Form method="post">
                <Stack gap="sm">
                  <input type="hidden" name="intent" value="update" />
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                    <TextInput
                      label="Название объекта"
                      name="name"
                      size="sm"
                      defaultValue={object.name}
                      required
                    />
                    <TextInput
                      label="Адрес"
                      name="address"
                      size="sm"
                      defaultValue={object.address ?? ""}
                    />
                    <NativeSelect
                      label="Клиент объекта"
                      name="clientId"
                      size="sm"
                      defaultValue={object.clientId ?? ""}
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
                    size="sm"
                    defaultValue={object.note}
                    autosize
                    minRows={2}
                    maxRows={6}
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
              description="Сметы сохранят адрес, но связь с карточкой пропадёт."
            >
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
                <Button type="submit" variant="light" color="red" size="sm">
                  Удалить объект
                </Button>
              </Form>
            </DataPanel>
          </>
        )}
      </PageGrid>
    </PageShell>
  );
}
