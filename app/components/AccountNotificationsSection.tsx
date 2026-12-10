import {
  Alert,
  Anchor,
  Button,
  Code,
  Divider,
  Group,
  Paper,
  Stack,
  Switch,
  Text,
} from "@mantine/core";
import { Form } from "react-router";

import type { NotificationPreferences } from "../lib/notifications/types";
import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

type TelegramSettings = {
  linked: boolean;
  username: string | null;
  botUsername: string | null;
  codeTtlMinutes: number;
};

/**
 * The account page's notification switches and the Telegram link.
 *
 * The Telegram switch is only useful after a chat is linked, so it is disabled
 * until then instead of silently dropping messages. A link code is generated
 * by one form, shown once in the response, and consumed by /start in the bot;
 * the page never reads a code back from the database.
 */
export function AccountNotificationsSection({
  preferences,
  telegram,
  code,
  submission,
}: {
  preferences: NotificationPreferences;
  telegram: TelegramSettings;
  code?: string;
  submission: (intent: string) => SubmissionPhase;
}) {
  const botLink =
    code && telegram.botUsername
      ? "https://t.me/" +
        telegram.botUsername +
        "?start=" +
        encodeURIComponent(code)
      : null;

  return (
    <Section
      title="Уведомления"
      description="Выберите, как получать события по сметам. Одно событие приходит один раз, повторные сообщения не отправляются."
    >
      <Stack gap="lg">
        <Form method="post">
          <input type="hidden" name="intent" value="notifications" />
          <Stack gap="md">
            <Switch
              name="email"
              value="on"
              label="Почта"
              description="Просмотр, согласование и оплата по смете."
              defaultChecked={preferences.emailEnabled}
            />
            <Switch
              name="telegram"
              value="on"
              label="Telegram"
              description={
                telegram.linked
                  ? "Просмотр, согласование и оплата приходят в привязанный чат."
                  : "Сначала привяжите Telegram ниже."
              }
              defaultChecked={preferences.telegramEnabled}
              disabled={!telegram.linked}
            />
            <Switch
              name="push"
              value="on"
              label="Уведомления в браузере"
              description="Push-канал подключится позже."
              defaultChecked={preferences.pushEnabled}
            />
            <Divider />
            <Switch
              name="digest"
              value="on"
              label="Дайджест"
              description="Одно письмо за период вместо отдельного письма на каждое событие. Работает при включённой почте."
              defaultChecked={preferences.digestEnabled}
            />
            <Button
              type="submit"
              variant="light"
              w="fit-content"
              loading={submission("notifications").phase === "submitting"}
            >
              Сохранить настройки
            </Button>
          </Stack>
        </Form>

        <Divider label="Telegram" labelPosition="left" />

        <Stack gap="sm">
          {telegram.linked ? (
            <Text size="sm" c="dimmed">
              {telegram.username
                ? "Привязан аккаунт @" + telegram.username + "."
                : "Аккаунт привязан к этому боту."}
            </Text>
          ) : (
            <Text size="sm" c="dimmed">
              Аккаунт не привязан: уведомления в Telegram не отправляются.
            </Text>
          )}

          {code ? (
            <Paper withBorder p="sm" radius="sm">
              <Stack gap={6}>
                <Text size="sm">
                  Откройте бота и отправьте команду с кодом:
                </Text>
                <Code block>{"/start " + code}</Code>
                <Text size="xs" c="dimmed">
                  Код одноразовый и действует {telegram.codeTtlMinutes} мин.
                </Text>
                {botLink ? (
                  <Anchor href={botLink} target="_blank" rel="noreferrer">
                    Открыть @{telegram.botUsername}
                  </Anchor>
                ) : (
                  <Alert color="yellow" variant="light" p="xs">
                    Бот Telegram ещё не настроен, поэтому привязка не
                    завершится. Сообщите об этом администратору сервиса.
                  </Alert>
                )}
              </Stack>
            </Paper>
          ) : null}

          <Group gap="sm">
            <Form method="post">
              <input type="hidden" name="intent" value="telegram-link" />
              <Button
                type="submit"
                variant="light"
                loading={submission("telegram-link").phase === "submitting"}
              >
                {telegram.linked || code
                  ? "Получить новый код"
                  : "Привязать Telegram"}
              </Button>
            </Form>

            {telegram.linked ? (
              <Form method="post">
                <input type="hidden" name="intent" value="telegram-unlink" />
                <Button
                  type="submit"
                  color="red"
                  variant="subtle"
                  loading={submission("telegram-unlink").phase === "submitting"}
                >
                  Отвязать Telegram
                </Button>
              </Form>
            ) : null}
          </Group>
        </Stack>
      </Stack>
    </Section>
  );
}
