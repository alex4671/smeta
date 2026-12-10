import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import IconSend from "@tabler/icons-react/icons/IconSend";
import { useFetcher } from "react-router";

import type { Locale } from "../../lib/i18n/locale";
import { t } from "../../lib/i18n/messages";
import {
  PORTAL_MESSAGE_BODY_MAX,
  PORTAL_MESSAGE_NAME_MAX,
} from "../../lib/portal/messages";

export type PortalThreadMessage = {
  id: string;
  author: "customer" | "owner";
  authorLabel: string;
  body: string;
  timeLabel: string;
};

export type PortalMessageActionData = {
  ok?: string;
  error?: string;
};

type PublicPortalMessagesProps = {
  action: string;
  locale: Locale;
  /** One random id per page render; makes a repeated POST one message. */
  requestId: string;
  canMessage: boolean;
  clientName: string | null;
  messages: PortalThreadMessage[];
};

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

/**
 * The customer's thread on the public page. The customer can write without an
 * account, but only with an explicit consent, exactly like an approval. The
 * owner's replies appear in the same list, so one page answers both "what did
 * I ask" and "what did they say".
 */
export function PublicPortalMessages({
  action,
  locale,
  requestId,
  canMessage,
  clientName,
  messages,
}: PublicPortalMessagesProps) {
  const fetcher = useFetcher<PortalMessageActionData>();
  const result = fetcher.data;
  const busy = fetcher.state !== "idle";

  return (
    <Paper
      withBorder
      p="md"
      radius="md"
      id="messages"
      data-testid="portal-messages"
    >
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            {t(locale, "approval.messagesTitle")}
          </Title>
          <Text size="sm" c="dimmed">
            {t(locale, "approval.messagesHint")}
          </Text>
        </Stack>

        {messages.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t(locale, "approval.messagesEmpty")}
          </Text>
        ) : (
          <Stack gap="sm">
            {messages.map((message) => (
              <Paper
                key={message.id}
                withBorder
                p="sm"
                radius="sm"
                data-testid="portal-message"
                data-author={message.author}
              >
                <Stack gap={4}>
                  <Group gap="xs" wrap="wrap">
                    <Badge
                      color={message.author === "owner" ? "blue" : "gray"}
                      variant="light"
                    >
                      {message.authorLabel}
                    </Badge>
                    <Text size="xs" c="dimmed">
                      {message.timeLabel}
                    </Text>
                  </Group>
                  <Text
                    size="sm"
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    {message.body}
                  </Text>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}

        {canMessage ? (
          <fetcher.Form key={requestId} method="post" action={action}>
            <Stack gap="md">
              <input type="hidden" name="intent" value="message" />
              <input type="hidden" name="requestId" value={requestId} />
              <TextInput
                name="name"
                label={t(locale, "approval.nameLabel")}
                placeholder={t(locale, "approval.namePlaceholder")}
                required
                maxLength={PORTAL_MESSAGE_NAME_MAX}
                defaultValue={clientName ?? ""}
                styles={TOUCH_INPUT}
              />
              <Textarea
                name="body"
                label={t(locale, "approval.messageLabel")}
                placeholder={t(locale, "approval.messagePlaceholder")}
                required
                autosize
                minRows={3}
                maxLength={PORTAL_MESSAGE_BODY_MAX}
              />
              <Checkbox
                name="consent"
                value="yes"
                required
                label={
                  <>
                    {t(locale, "approval.consent")}{" "}
                    <Anchor
                      href="/legal/privacy"
                      target="_blank"
                      size="sm"
                      style={{ display: "block", marginTop: 4 }}
                    >
                      {t(locale, "approval.privacy")}
                    </Anchor>
                  </>
                }
              />
              {result?.error ? <Alert color="red">{result.error}</Alert> : null}
              {result?.ok ? (
                <Alert color="green" title={t(locale, "approval.sent")}>
                  {result.ok}
                </Alert>
              ) : null}
              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  loading={busy}
                  leftSection={<IconSend size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                >
                  {t(locale, "approval.sendMessage")}
                </Button>
              </Group>
            </Stack>
          </fetcher.Form>
        ) : (
          <Text size="sm" c="dimmed">
            {t(locale, "approval.messagesUnavailable")}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
