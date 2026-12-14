import { randomUUID } from "node:crypto";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import IconBell from "@tabler/icons-react/icons/IconBell";
import { useState } from "react";
import { data, Form, Link, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.sales";
import { Notification } from "../components/Notification";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import { estimateStatusLabel } from "../lib/estimates/status";
import { getFollowUpAiQuota, runFollowUpAi } from "../lib/sales/ai.server";
import {
  FOLLOW_UP_CHANNELS,
  isFollowUpChannel,
  isFollowUpSource,
  telegramFollowUpHref,
  whatsappFollowUpHref,
  type FollowUpChannel,
} from "../lib/sales/follow-up";
import {
  listSalesFollowUps,
  recordFollowUpAction,
} from "../lib/sales/follow-up.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";

export function meta() {
  return [
    { title: "Продажи – Смета" },
    {
      name: "description",
      content: "Напоминания по сметам, которые посмотрели, но не согласовали",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const [items, quota] = await Promise.all([
    listSalesFollowUps(user.id),
    getFollowUpAiQuota(user.id),
  ]);

  return {
    items: items.map((item) => ({
      ...item,
      statusLabel: estimateStatusLabel(item.status),
      lastViewedLabel: formatRuDate(item.lastViewedAt),
      amountLabel: formatRub(item.amountMinor),
      requestId: randomUUID(),
    })),
    quota,
  };
}

const intentSchema = z.enum(["send", "dismiss", "generate"]);

function textField(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function channelField(formData: FormData): FollowUpChannel {
  const value = textField(formData, "channel");

  return isFollowUpChannel(value) ? value : "copy";
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));
  const estimateId = textField(formData, "estimateId");

  if (!intent.success || estimateId.length === 0) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "generate") {
    const result = await runFollowUpAi(user.id, estimateId);

    if (result.ok) {
      return data({
        intent: "generate" as const,
        estimateId,
        message: result.message,
        source: "ai" as const,
        ok: "Подготовили другой текст. Проверьте его перед отправкой.",
      });
    }

    if (result.reason === "not_found") {
      return data({ error: result.message }, { status: 404 });
    }

    if (result.reason === "not_eligible") {
      return data({ error: result.message }, { status: 409 });
    }

    return data({
      intent: "generate" as const,
      estimateId,
      message: result.fallback,
      source: "template" as const,
      error: result.message,
    });
  }

  const requestId = textField(formData, "requestId");

  if (requestId.length === 0) {
    return data(
      { error: "Обновите страницу и попробуйте ещё раз." },
      {
        status: 400,
      },
    );
  }

  // The same rendered card carries one id for both buttons; scoping it by the
  // intent keeps a send and a dismissal from deduplicating each other.
  const actionRequestId = requestId + ":" + intent.data;

  if (intent.data === "dismiss") {
    const result = await recordFollowUpAction({
      userId: user.id,
      estimateId,
      kind: "dismissed",
      channel: "none",
      message: "",
      source: "template",
      requestId: actionRequestId,
    });

    if (!result.ok) {
      return data(
        {
          error:
            result.reason === "not_found"
              ? "Смета не найдена."
              : "Не удалось сохранить отказ. Обновите страницу и попробуйте ещё раз.",
        },
        { status: result.reason === "not_found" ? 404 : 409 },
      );
    }

    return data({
      intent: "dismiss" as const,
      ok: "Больше не будем предлагать напоминание по этой смете, пока заказчик не откроет её снова.",
    });
  }

  const message = textField(formData, "message");
  const sourceValue = textField(formData, "source");
  const result = await recordFollowUpAction({
    userId: user.id,
    estimateId,
    kind: "sent",
    channel: channelField(formData),
    message,
    source: isFollowUpSource(sourceValue) ? sourceValue : "template",
    requestId: actionRequestId,
  });

  if (result.ok) {
    return data({
      intent: "send" as const,
      ok:
        result.reminderNumber >= 3
          ? "Напоминание учтено. Это было третье и последнее напоминание по этой смете."
          : "Напоминание учтено. Следующее можно отправить не раньше чем через неделю.",
    });
  }

  if (result.reason === "not_found") {
    return data({ error: "Смета не найдена." }, { status: 404 });
  }

  if (result.reason === "invalid") {
    return data(
      { error: "Текст сообщения пуст или слишком длинный." },
      {
        status: 400,
      },
    );
  }

  if (result.reason === "limit") {
    return data(
      { error: "Лимит напоминаний по этой смете исчерпан." },
      { status: 409 },
    );
  }

  if (result.reason === "cooldown") {
    const next = result.nextEligibleAt
      ? " Следующее можно отправить " +
        formatRuDate(result.nextEligibleAt) +
        "."
      : "";

    return data(
      { error: "Неделя ещё не прошла с прошлого напоминания." + next },
      { status: 409 },
    );
  }

  return data(
    {
      error:
        "Смета уже согласована, оплачена или отклонена — напоминание не нужно.",
    },
    { status: 409 },
  );
}

type CardItem = Route.ComponentProps["loaderData"]["items"][number];

function FollowUpCard({
  item,
  initialMessage,
  quotaRemaining,
}: {
  item: CardItem;
  initialMessage: string;
  quotaRemaining: number;
}) {
  const [message, setMessage] = useState(initialMessage);
  const [channel, setChannel] = useState<FollowUpChannel>(
    item.suggestedChannel,
  );
  const [copied, setCopied] = useState(false);
  const navigation = useNavigation();
  const sending =
    navigation.formData?.get("intent") === "send" &&
    navigation.formData?.get("estimateId") === item.estimateId;
  const whatsapp = whatsappFollowUpHref(item.clientPhone, message);
  const telegram = telegramFollowUpHref(message, item.shareUrl);

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Paper withBorder p="md" radius="md" data-testid="follow-up-card">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={4} style={{ minWidth: 0 }}>
            <Group gap="sm" wrap="wrap" align="center">
              <Anchor
                component={Link}
                to={"/estimates/" + item.estimateId}
                fw={600}
                style={{ overflowWrap: "anywhere" }}
              >
                {item.title}
              </Anchor>
              <Badge variant="light">{item.statusLabel}</Badge>
            </Group>
            <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {item.clientName ? item.clientName : "Клиент не указан"}
              {item.objectName ? " · " + item.objectName : ""}
              {item.number ? " · № " + item.number : ""}
            </Text>
            <Text size="sm">
              {item.amountLabel} · просмотров: {item.viewCount} · последний{" "}
              {item.lastViewedLabel}
            </Text>
          </Stack>
          <Badge variant="default">
            Напоминание {item.reminderNumber} из {item.maxReminders}
          </Badge>
        </Group>

        <Group gap="sm" wrap="wrap">
          <Form method="post">
            <input type="hidden" name="intent" value="generate" />
            <input type="hidden" name="estimateId" value={item.estimateId} />
            <Button
              type="submit"
              variant="light"
              size="sm"
              disabled={quotaRemaining <= 0}
            >
              Подготовить с ИИ
            </Button>
          </Form>
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={copyMessage}
          >
            {copied ? "Скопировано" : "Скопировать текст"}
          </Button>
          {whatsapp ? (
            <Button
              component="a"
              href={whatsapp}
              target="_blank"
              rel="noreferrer"
              variant="default"
              size="sm"
            >
              Открыть WhatsApp
            </Button>
          ) : null}
          {telegram ? (
            <Button
              component="a"
              href={telegram}
              target="_blank"
              rel="noreferrer"
              variant="default"
              size="sm"
            >
              Telegram
            </Button>
          ) : null}
          {item.shareUrl ? null : (
            <Text size="xs" c="dimmed">
              У сметы нет активной ссылки — создайте её в редакторе.
            </Text>
          )}
        </Group>

        <Form method="post">
          <Stack gap="sm">
            <input type="hidden" name="intent" value="send" />
            <input type="hidden" name="estimateId" value={item.estimateId} />
            <input type="hidden" name="requestId" value={item.requestId} />
            <input
              type="hidden"
              name="source"
              value={initialMessage === item.message ? "template" : "ai"}
            />
            <Textarea
              name="message"
              label="Готовое сообщение"
              value={message}
              onChange={(event) => setMessage(event.currentTarget.value)}
              autosize
              minRows={3}
              maxRows={8}
              maxLength={1000}
              size="sm"
            />
            <NativeSelect
              name="channel"
              label="Канал"
              size="sm"
              value={channel}
              onChange={(event) =>
                setChannel(event.currentTarget.value as FollowUpChannel)
              }
              data={FOLLOW_UP_CHANNELS.filter((value) => value !== "none").map(
                (value) => ({
                  value,
                  label:
                    value === "whatsapp"
                      ? "WhatsApp"
                      : value === "telegram"
                        ? "Telegram"
                        : "Скопировать вручную",
                }),
              )}
            />
            <Group gap="sm" wrap="wrap">
              <Button type="submit" size="sm" loading={sending}>
                Отметить отправленным
              </Button>
              <Text size="xs" c="dimmed">
                Сообщение отправляете вы — сервис ничего не пишет заказчику сам.
              </Text>
            </Group>
          </Stack>
        </Form>

        <Form method="post">
          <input type="hidden" name="intent" value="dismiss" />
          <input type="hidden" name="estimateId" value={item.estimateId} />
          <input type="hidden" name="requestId" value={item.requestId} />
          <Button type="submit" variant="subtle" color="gray" size="sm">
            Не напоминать
          </Button>
        </Form>
      </Stack>
    </Paper>
  );
}

export default function SalesFollowUps({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const generated =
    actionData && "intent" in actionData && actionData.intent === "generate"
      ? actionData
      : null;

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Продажи"
          description="Сметы, которые посмотрели, но пока не согласовали и не оплатили. Текст можно поправить, скопировать или открыть в мессенджере. После отправки отметьте её — следующее напоминание будет не раньше чем через неделю."
        />

        <Alert variant="light" color="gray">
          Сервис не отправляет сообщения заказчику автоматически. Вы сами
          проверяете сумму, объект и текст, отправляете его из своего
          мессенджера и подтверждаете отправку. По отклонённым сметам
          напоминаний нет.
        </Alert>

        <Group gap="sm" wrap="wrap">
          <Badge variant="light">
            ИИ-подсказки: {loaderData.quota.used} из {loaderData.quota.limit} в
            этом месяце
          </Badge>
          <Text size="sm" c="dimmed">
            Без ИИ доступен готовый шаблон — он не расходует лимит.
          </Text>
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

        {loaderData.items.length === 0 ? (
          <EmptyState
            icon={<IconBell size={22} stroke={1.75} />}
            title="Сейчас напоминать не о чем."
            description="Сюда попадут сметы, которые клиент открыл, но не согласовал и не оплатил. Отклонённые и согласованные сметы не показываются."
            actions={
              <Button component={Link} to="/estimates" variant="default">
                К сметам
              </Button>
            }
          />
        ) : (
          <Stack gap="lg">
            {loaderData.items.map((item) => {
              const message =
                generated && generated.estimateId === item.estimateId
                  ? generated.message
                  : item.message;

              return (
                <FollowUpCard
                  key={item.estimateId + ":" + message}
                  item={item}
                  initialMessage={message}
                  quotaRemaining={loaderData.quota.remaining}
                />
              );
            })}
          </Stack>
        )}
      </PageGrid>
    </PageShell>
  );
}
