import { Button, Divider, Stack, Switch } from "@mantine/core";
import { Form } from "react-router";

import type { NotificationPreferences } from "../lib/notifications/types";
import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/**
 * The account page's notification switches. The channels are independent, but
 * a digest without email has no transport, so the server clears that
 * combination on save.
 */
export function AccountNotificationsSection({
  preferences,
  submission,
}: {
  preferences: NotificationPreferences;
  submission: (intent: string) => SubmissionPhase;
}) {
  return (
    <Section
      title="Уведомления"
      description="Выберите, как получать события по сметам. Одно событие приходит один раз, повторные сообщения не отправляются."
    >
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
            description="Канал подключится позже. Сейчас уведомления в Telegram не отправляются."
            defaultChecked={preferences.telegramEnabled}
          />
          <Switch
            name="push"
            value="on"
            label="Push"
            description="Уведомления в браузере. Канал подключится позже."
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
    </Section>
  );
}
