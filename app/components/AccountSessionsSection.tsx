import { Badge, Button, Group, Stack, Text } from "@mantine/core";
import { Form } from "react-router";

import type { AccountSession } from "../lib/auth/account.server";
import { formatRuDate } from "../lib/utils/dates";
import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/** "Chrome · Windows" instead of a three-line User-Agent string. */
function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return "Неизвестное устройство";

  const browser = /YaBrowser/u.test(userAgent)
    ? "Яндекс Браузер"
    : /Edg\//u.test(userAgent)
      ? "Edge"
      : /Chrome\//u.test(userAgent)
        ? "Chrome"
        : /Firefox\//u.test(userAgent)
          ? "Firefox"
          : /Safari\//u.test(userAgent)
            ? "Safari"
            : "Браузер";

  const os = /Windows/u.test(userAgent)
    ? "Windows"
    : /Android/u.test(userAgent)
      ? "Android"
      : /iPhone|iPad/u.test(userAgent)
        ? "iOS"
        : /Mac OS X/u.test(userAgent)
          ? "macOS"
          : /Linux/u.test(userAgent)
            ? "Linux"
            : null;

  return os ? browser + " · " + os : browser;
}

/** The signed-in devices and the two revoke controls. */
export function AccountSessionsSection({
  sessions,
  submission,
}: {
  sessions: AccountSession[];
  submission: (intent: string) => SubmissionPhase;
}) {
  return (
    <Section
      title="Сессии"
      description="Устройства, которые сейчас вошли в аккаунт."
    >
      <Stack gap="sm">
        {sessions.map((session) => (
          <Group key={session.id} justify="space-between" wrap="nowrap">
            <Stack gap={2}>
              <Group gap="xs">
                <Text size="sm">{deviceLabel(session.userAgent)}</Text>
                {session.isCurrent ? (
                  <Badge variant="light">Это устройство</Badge>
                ) : null}
              </Group>
              <Text size="xs" c="dimmed">
                {session.ipAddress ?? "Неизвестный IP"} · Начата{" "}
                {formatRuDate(session.createdAt)} · Истекает{" "}
                {formatRuDate(session.expiresAt)}
              </Text>
            </Stack>
            {!session.isCurrent ? (
              <Form method="post">
                <input type="hidden" name="intent" value="revoke-session" />
                <input type="hidden" name="sessionId" value={session.id} />
                <Button
                  type="submit"
                  variant="subtle"
                  color="red"
                  size="xs"
                  loading={submission("revoke-session").phase === "submitting"}
                >
                  Завершить
                </Button>
              </Form>
            ) : null}
          </Group>
        ))}
      </Stack>

      {sessions.length > 1 ? (
        <Form method="post">
          <input type="hidden" name="intent" value="revoke-others" />
          <Button
            type="submit"
            variant="light"
            w="fit-content"
            loading={submission("revoke-others").phase === "submitting"}
          >
            Завершить другие сессии
          </Button>
        </Form>
      ) : null}
    </Section>
  );
}
