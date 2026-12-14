import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Code,
  Divider,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import IconKey from "@tabler/icons-react/icons/IconKey";
import IconSend from "@tabler/icons-react/icons/IconSend";
import IconWebhook from "@tabler/icons-react/icons/IconWebhook";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.integrations";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import {
  API_SCOPES,
  apiScopeLabel,
  type ApiScope,
} from "../lib/integrations/api-key";
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
} from "../lib/integrations/api-keys.server";
import {
  createWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  rotateWebhookSecret,
  setWebhookEndpointActive,
} from "../lib/integrations/webhooks.server";
import {
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  parseWebhookEvents,
  type WebhookEventType,
} from "../lib/integrations/webhook";

/**
 * /integrations — the owner-facing API and webhook settings.
 *
 * The plan gate is checked in the loader and again in the action and in every
 * server function, so a stale tab cannot create a credential after a
 * downgrade. The plaintext API key and the webhook signing secret appear in
 * `actionData` once and never in a loader response.
 */

export function meta() {
  return [
    { title: "Интеграции – Смета" },
    {
      name: "description",
      content: "API-ключи, webhook и выгрузка данных",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const intentSchema = z.enum([
  "create-key",
  "revoke-key",
  "create-webhook",
  "toggle-webhook",
  "rotate-secret",
]);

function formatDateTime(value: Date): string {
  const iso = value.toISOString();
  const [year, month, day] = iso.slice(0, 10).split("-");

  return day + "." + month + "." + year + " " + iso.slice(11, 16);
}

function eventLabels(events: string): string {
  const parsed = parseWebhookEvents(events);

  return parsed === "*"
    ? "Все события"
    : parsed.map((event) => WEBHOOK_EVENT_LABELS[event]).join(", ");
}

function deliveryStateLabel(state: string): string {
  switch (state) {
    case "sent":
      return "Доставлено";
    case "pending":
      return "В очереди";
    case "claimed":
      return "Отправляется";
    case "failed":
      return "Ошибка, повтор";
    case "skipped":
      return "Пропущено";
    default:
      return state;
  }
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const entitlements = await getEntitlements(user.id);

  if (!entitlements.features.api) {
    return data(
      {
        allowed: false as const,
        origin: new URL(request.url).origin,
      },
      { status: 403 },
    );
  }

  const [keys, endpoints, deliveries] = await Promise.all([
    listApiKeys(user.id),
    listWebhookEndpoints(user.id),
    listWebhookDeliveries(user.id),
  ]);

  return {
    allowed: true as const,
    origin: new URL(request.url).origin,
    keys: keys.map((key) => ({
      id: key.id,
      name: key.name,
      keyPrefix: key.keyPrefix,
      scopes: key.scopes.map((scope) => apiScopeLabel(scope)),
      createdAt: formatDateTime(key.createdAt),
      lastUsedAt: key.lastUsedAt ? formatDateTime(key.lastUsedAt) : null,
      revokedAt: key.revokedAt ? formatDateTime(key.revokedAt) : null,
    })),
    endpoints: endpoints.map((endpoint) => ({
      id: endpoint.id,
      name: endpoint.name,
      url: endpoint.url,
      events: eventLabels(endpoint.events),
      active: endpoint.active,
      createdAt: formatDateTime(endpoint.createdAt),
    })),
    deliveries: deliveries.map((delivery) => ({
      id: delivery.id,
      endpointName: delivery.endpointName,
      event: delivery.eventName,
      eventLabel:
        WEBHOOK_EVENT_LABELS[delivery.eventName as WebhookEventType] ??
        delivery.eventName,
      state: delivery.state,
      stateLabel: deliveryStateLabel(delivery.state),
      attempts: delivery.attempts,
      responseStatus: delivery.responseStatus,
      lastError: delivery.lastError,
      createdAt: formatDateTime(delivery.createdAt),
      deliveredAt: delivery.deliveredAt
        ? formatDateTime(delivery.deliveredAt)
        : null,
    })),
    scopes: API_SCOPES.map((scope) => ({
      value: scope,
      label: apiScopeLabel(scope),
    })),
    eventTypes: WEBHOOK_EVENT_TYPES.map((event) => ({
      value: event,
      label: WEBHOOK_EVENT_LABELS[event],
    })),
  };
}

function gate() {
  return data(
    {
      error:
        "API и webhooks входят в тариф «Бригада». Оформите его, чтобы подключить интеграции.",
    },
    { status: 403 },
  );
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const entitlements = await getEntitlements(user.id);

  if (!entitlements.features.api) return gate();

  const form = await request.formData();
  const intent = intentSchema.safeParse(form.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "create-key") {
    const scopes = form.getAll("scopes").map(String);
    const created = await createApiKey(user.id, {
      name: String(form.get("name") ?? ""),
      scopes,
    });

    if (!created.ok) {
      return data({ error: created.error }, { status: 400 });
    }

    return data({
      ok: "Ключ создан. Скопируйте его сейчас — полностью он показывается один раз.",
      newKey: created.key.key,
      newKeyName: created.key.name,
    });
  }

  if (intent.data === "revoke-key") {
    const revoked = await revokeApiKey(
      user.id,
      String(form.get("keyId") ?? ""),
    );

    return revoked
      ? data({ ok: "Ключ отозван." })
      : data({ error: "Ключ не найден." }, { status: 404 });
  }

  if (intent.data === "create-webhook") {
    const created = await createWebhookEndpoint(user.id, {
      name: String(form.get("name") ?? ""),
      url: String(form.get("url") ?? ""),
      events: form.getAll("events").map(String),
    });

    if (!created.ok) {
      return data({ error: created.error }, { status: 400 });
    }

    return data({
      ok: "Webhook подключён. Сохраните секрет подписи — он показывается один раз.",
      newSecret: created.endpoint.secret,
      newWebhookName: created.endpoint.name,
    });
  }

  if (intent.data === "toggle-webhook") {
    const active = String(form.get("active") ?? "") === "1";
    const saved = await setWebhookEndpointActive(
      user.id,
      String(form.get("endpointId") ?? ""),
      active,
    );

    return saved
      ? data({ ok: active ? "Webhook включён." : "Webhook выключен." })
      : data({ error: "Webhook не найден." }, { status: 404 });
  }

  const secret = await rotateWebhookSecret(
    user.id,
    String(form.get("endpointId") ?? ""),
  );

  return secret
    ? data({
        ok: "Секрет обновлён. Старые подписи больше не проверятся.",
        newSecret: secret,
        newWebhookName: "Новый секрет",
      })
    : data({ error: "Webhook не найден." }, { status: 404 });
}

export default function IntegrationsPage({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  if (!loaderData.allowed) {
    return (
      <PageShell>
        <PageGrid>
          <DataPanel title="Интеграции">
            <Alert color="blue" variant="light" title="Нужен тариф «Бригада»">
              <Stack gap="sm">
                <Text size="sm">
                  API-ключи, webhooks и выгрузка для Google Sheets и 1С входят в
                  «Бригада». На младших тарифах данные доступны через обычные
                  страницы и PDF.
                </Text>
                <Button
                  component={Link}
                  to="/billing"
                  variant="light"
                  size="sm"
                  style={{ alignSelf: "flex-start" }}
                >
                  Перейти к тарифам
                </Button>
              </Stack>
            </Alert>
          </DataPanel>
        </PageGrid>
      </PageShell>
    );
  }

  const { origin, keys, endpoints, deliveries, scopes, eventTypes } =
    loaderData;
  // The action has several success shapes; one permissive view keeps the page
  // readable without a chain of `in` guards for every optional field.
  const result = actionData as
    | {
        ok?: string;
        error?: string;
        newKey?: string;
        newKeyName?: string;
        newSecret?: string;
        newWebhookName?: string;
      }
    | undefined;

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Интеграции"
          description="API для чтения и создания смет, клиентов и объектов, исходящие webhooks и выгрузка CSV. Секреты видны только на сервере."
        />

        {result?.ok ? (
          <Notification type="success" message={result.ok} resetKey={result} />
        ) : null}

        {result?.error ? (
          <Notification type="error" message={result.error} resetKey={result} />
        ) : null}

        {result?.newKey ? (
          <Alert
            color="orange"
            variant="light"
            title="Ключ показывается один раз"
          >
            <Stack gap="xs">
              <Text size="sm">
                {result.newKeyName}: скопируйте значение в хранилище секретов.
                Второй раз мы его не покажем.
              </Text>
              <Code block>{result.newKey}</Code>
            </Stack>
          </Alert>
        ) : null}

        {result?.newSecret ? (
          <Alert color="orange" variant="light" title="Секрет подписи">
            <Stack gap="xs">
              <Text size="sm">
                {result.newWebhookName}: этим секретом подписываются запросы.
                Принимающая сторона должна проверить HMAC.
              </Text>
              <Code block>{result.newSecret}</Code>
            </Stack>
          </Alert>
        ) : null}

        <DataPanel
          title="API-ключи"
          description="Ключ даёт доступ только к выбранным правам. Отзыв действует сразу."
        >
          <Form method="post">
            <input type="hidden" name="intent" value="create-key" />
            <Stack gap="sm">
              <TextInput
                name="name"
                label="Название"
                placeholder="amoCRM, отчётность, 1С"
                required
                maxLength={80}
                size="sm"
              />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                {scopes.map((scope: { value: ApiScope; label: string }) => (
                  <Checkbox
                    key={scope.value}
                    name="scopes"
                    value={scope.value}
                    label={scope.label}
                    defaultChecked
                  />
                ))}
              </SimpleGrid>
              <Button
                type="submit"
                size="sm"
                style={{ alignSelf: "flex-start" }}
              >
                Создать ключ
              </Button>
            </Stack>
          </Form>

          {keys.length === 0 ? (
            <EmptyState
              icon={<IconKey size={22} stroke={1.75} />}
              title="Ключей пока нет."
            />
          ) : (
            <Table.ScrollContainer minWidth={640}>
              <Table highlightOnHover verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Название</Table.Th>
                    <Table.Th>Ключ</Table.Th>
                    <Table.Th>Права</Table.Th>
                    <Table.Th>Создан</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {keys.map((key) => (
                    <Table.Tr key={key.id}>
                      <Table.Td>
                        <Text size="sm">{key.name}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Code>{key.keyPrefix}</Code>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{key.scopes.join(", ")}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{key.createdAt}</Text>
                        <Text size="xs" c="dimmed">
                          {key.revokedAt
                            ? "Отозван " + key.revokedAt
                            : key.lastUsedAt
                              ? "Использован " + key.lastUsedAt
                              : "Не использован"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {key.revokedAt ? (
                          <Badge color="gray" variant="light">
                            Отозван
                          </Badge>
                        ) : (
                          <Form method="post">
                            <input
                              type="hidden"
                              name="intent"
                              value="revoke-key"
                            />
                            <input type="hidden" name="keyId" value={key.id} />
                            <Button
                              type="submit"
                              size="compact-sm"
                              variant="light"
                              color="red"
                            >
                              Отозвать
                            </Button>
                          </Form>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}

          <Divider />
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              Пример запроса
            </Text>
            <Code block>
              {[
                "curl " + origin + "/api/v1/estimates",
                '  -H "Authorization: Bearer smeta_sk_..."',
              ].join("\n")}
            </Code>
            <Text size="xs" c="dimmed">
              Документация: docs/integrations.md в репозитории. Ошибки
              возвращаются JSON с полями code и message, пагинация — через
              nextCursor.
            </Text>
          </Stack>
        </DataPanel>

        <DataPanel
          title="Исходящие webhooks"
          description="Подпись HMAC, повторы с backoff и журнал доставок. Каждое событие несёт идентификатор доставки."
        >
          <Form method="post">
            <input type="hidden" name="intent" value="create-webhook" />
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  name="name"
                  label="Название"
                  placeholder="Приёмник CRM"
                  required
                  maxLength={100}
                  size="sm"
                />
                <TextInput
                  name="url"
                  label="HTTPS-адрес"
                  placeholder="https://example.com/smeta/webhook"
                  required
                  maxLength={500}
                  size="sm"
                />
              </SimpleGrid>
              <Text size="sm" fw={600}>
                События
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                {eventTypes.map((event) => (
                  <Checkbox
                    key={event.value}
                    name="events"
                    value={event.value}
                    label={event.label}
                    defaultChecked
                  />
                ))}
              </SimpleGrid>
              <Button
                type="submit"
                size="sm"
                style={{ alignSelf: "flex-start" }}
              >
                Подключить webhook
              </Button>
            </Stack>
          </Form>

          {endpoints.length === 0 ? (
            <EmptyState
              icon={<IconWebhook size={22} stroke={1.75} />}
              title="Приёмников пока нет."
            />
          ) : (
            <Stack gap="sm">
              {endpoints.map((endpoint) => (
                <Paper key={endpoint.id} withBorder p="sm" radius="md">
                  <Stack gap={4}>
                    <Group justify="space-between" gap="sm" wrap="wrap">
                      <Group gap="xs">
                        <Text fw={600}>{endpoint.name}</Text>
                        <Badge
                          color={endpoint.active ? "green" : "gray"}
                          variant="light"
                        >
                          {endpoint.active ? "Включён" : "Выключен"}
                        </Badge>
                      </Group>
                      <Text size="xs" c="dimmed">
                        {endpoint.createdAt}
                      </Text>
                    </Group>
                    <Text size="xs" style={{ overflowWrap: "anywhere" }}>
                      {endpoint.url}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {endpoint.events}
                    </Text>
                    <Group gap="xs" wrap="wrap">
                      <Form method="post">
                        <input
                          type="hidden"
                          name="intent"
                          value="toggle-webhook"
                        />
                        <input
                          type="hidden"
                          name="endpointId"
                          value={endpoint.id}
                        />
                        <input
                          type="hidden"
                          name="active"
                          value={endpoint.active ? "0" : "1"}
                        />
                        <Button type="submit" size="compact-sm" variant="light">
                          {endpoint.active ? "Выключить" : "Включить"}
                        </Button>
                      </Form>
                      <Form method="post">
                        <input
                          type="hidden"
                          name="intent"
                          value="rotate-secret"
                        />
                        <input
                          type="hidden"
                          name="endpointId"
                          value={endpoint.id}
                        />
                        <Button type="submit" size="compact-sm" variant="light">
                          Сменить секрет
                        </Button>
                      </Form>
                    </Group>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          )}

          <Divider />
          <Stack gap="sm">
            <Text size="sm" fw={600}>
              Журнал доставок
            </Text>
            {deliveries.length === 0 ? (
              <EmptyState
                icon={<IconSend size={22} stroke={1.75} />}
                title="Доставок пока не было."
              />
            ) : (
              <Table.ScrollContainer minWidth={720}>
                <Table highlightOnHover verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Время</Table.Th>
                      <Table.Th>Приёмник</Table.Th>
                      <Table.Th>Событие</Table.Th>
                      <Table.Th>Статус</Table.Th>
                      <Table.Th>Ответ</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {deliveries.map((delivery) => (
                      <Table.Tr key={delivery.id}>
                        <Table.Td>
                          <Text size="sm">{delivery.createdAt}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{delivery.endpointName}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{delivery.eventLabel}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {delivery.stateLabel} · {delivery.attempts}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {delivery.responseStatus ??
                              delivery.lastError ??
                              "—"}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Stack>
        </DataPanel>

        <DataPanel
          title="Выгрузка и готовые коннекторы"
          description="CSV открывается в Google Sheets и импортируется в 1С. Отдельных живых коннекторов amoCRM и Битрикс24 пока нет."
        >
          <Stack gap="sm">
            <Button
              component="a"
              href="/integrations/export"
              variant="light"
              size="sm"
              w="fit-content"
            >
              Скачать сметы в CSV
            </Button>
            <Text size="sm">
              CSV содержит заголовок, UTF-8 с BOM, разделитель — запятая. Суммы
              в рублях с точкой, даты ISO. Для Google Sheets: «Файл → Импорт».
              Для 1С: загрузка из файла с теми же колонками.
            </Text>
            <Text size="sm" c="dimmed">
              amoCRM и Битрикс24 подключаются через ваш приёмник webhook:
              событие estimate.created содержит имя и телефон клиента, сумму и
              ссылку на смету. Это честная заготовка, а не двусторонняя
              синхронизация: изменения из CRM обратно в смету не приходят.
            </Text>
          </Stack>
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
