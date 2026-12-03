import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  Title,
} from "@mantine/core";
import IconSend from "@tabler/icons-react/icons/IconSend";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { PORTAL_MESSAGE_BODY_MAX } from "../../lib/portal/messages";
import type { PortalThreadMessage } from "./PublicPortalMessages";

type EstimatePortalMessagesPanelProps = {
  action: string;
  /** One random id per loader render; a double submit stores one reply. */
  requestId: string;
  messages: PortalThreadMessage[];
};

/**
 * The owner's side of the client portal. Every message the customer wrote on
 * the public page is listed here, newest last, and the owner can answer in the
 * same thread without leaving the editor. The reply appears on the customer's
 * page the next time it loads.
 */
export function EstimatePortalMessagesPanel({
  action,
  requestId,
  messages,
}: EstimatePortalMessagesPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const result = fetcher.data;
  const busy = fetcher.state !== "idle";

  return (
    <Paper withBorder p="md" radius="md" id="portal-messages">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Сообщения заказчика
          </Title>
          <Text size="sm" c="dimmed">
            Вопросы с публичной страницы. Ответ появится у заказчика в том же
            окне «Сообщения».
          </Text>
        </Stack>

        {messages.length === 0 ? (
          <Text size="sm" c="dimmed">
            Заказчик пока ничего не написал.
          </Text>
        ) : (
          <Stack gap="sm">
            {messages.map((message) => (
              <Paper
                key={message.id}
                withBorder
                p="sm"
                radius="sm"
                data-testid="portal-owner-message"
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

        <fetcher.Form key={messages.length} method="post" action={action}>
          <Stack gap="sm">
            <input type="hidden" name="intent" value="reply-portal-message" />
            <input type="hidden" name="requestId" value={requestId} />
            <Textarea
              name="body"
              label="Ответ заказчику"
              placeholder="Например: да, начнём в понедельник в 9:00."
              required
              autosize
              minRows={2}
              maxLength={PORTAL_MESSAGE_BODY_MAX}
              styles={{ input: { minHeight: 44 } }}
            />
            {result?.error ? <Alert color="red">{result.error}</Alert> : null}
            {result?.ok ? <Alert color="green">{result.ok}</Alert> : null}
            <Group gap="sm" wrap="wrap">
              <Button
                type="submit"
                loading={busy}
                leftSection={<IconSend size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                Отправить ответ
              </Button>
            </Group>
          </Stack>
        </fetcher.Form>
      </Stack>
    </Paper>
  );
}
