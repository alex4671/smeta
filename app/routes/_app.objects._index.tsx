import {
  Anchor,
  Box,
  Button,
  Divider,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconBuilding from "@tabler/icons-react/icons/IconBuilding";
import IconSearchOff from "@tabler/icons-react/icons/IconSearchOff";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.objects._index";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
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
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Объекты"
          description="Адреса, клиенты и все сметы по каждому объекту."
          actions={
            <>
              <Button component={Link} to="/clients" variant="default">
                Клиенты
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

        <DataPanel
          title="Фильтры"
          description="Поиск по названию или адресу — запрос остаётся в адресе страницы."
        >
          <Form method="get" action="/objects" key={search}>
            <Group gap="sm" align="flex-end" wrap="wrap">
              <TextInput
                label="Поиск"
                name="q"
                size="sm"
                defaultValue={search}
                placeholder="Название или адрес"
                style={{ flex: 1, minWidth: 220 }}
              />
              <Button type="submit" variant="default" size="sm">
                Показать
              </Button>
              <Button component={Link} to="/objects" variant="subtle" size="sm">
                Сбросить
              </Button>
            </Group>
          </Form>
        </DataPanel>

        <DataPanel title="Новый объект">
          <Form method="post">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="create" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Название объекта"
                  name="name"
                  size="sm"
                  required
                  placeholder="Квартира, офис, дом"
                />
                <TextInput
                  label="Адрес"
                  name="address"
                  size="sm"
                  placeholder="Улица, дом, квартира"
                />
                <NativeSelect
                  label="Клиент объекта"
                  name="clientId"
                  size="sm"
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
                size="sm"
                style={{ alignSelf: "flex-start" }}
              >
                Создать объект
              </Button>
            </Stack>
          </Form>
        </DataPanel>

        {objects.length > 0 ? (
          <DataPanel
            title="Список"
            description="Откройте карточку объекта, чтобы изменить данные и увидеть сметы."
          >
            <Stack gap={0}>
              {objects.map((entry, index) => (
                <Box key={entry.id} data-testid="object-card">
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
                          to={"/objects/" + entry.id}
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
                        {entry.address ?? "Адрес не указан"}
                      </Text>
                      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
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
                to="/objects"
                variant="default"
                size="sm"
              >
                Сбросить поиск
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<IconBuilding size={22} stroke={1.75} />}
            title="Пока нет объектов"
            description="Создайте объект здесь или прямо в смете — он появится в этом списке."
          />
        )}
      </PageGrid>
    </PageShell>
  );
}
