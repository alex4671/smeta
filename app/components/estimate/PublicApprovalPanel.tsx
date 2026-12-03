import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import IconCheck from "@tabler/icons-react/icons/IconCheck";
import IconMessage from "@tabler/icons-react/icons/IconMessage";
import IconX from "@tabler/icons-react/icons/IconX";
import { useState } from "react";
import { useFetcher } from "react-router";

import {
  estimateStatusLabel,
  type EstimateStatus,
} from "../../lib/estimates/status";
import {
  APPROVAL_COMMENT_MAX,
  APPROVAL_NAME_MAX,
} from "../../lib/estimates/approval";
import { ESTIMATE_APPROVAL_CONSENT_TEXT } from "../../lib/legal/consent-text";

export type ApprovalActionData = {
  ok?: string;
  error?: string;
  emailed?: boolean;
};

export type PublicApproval = {
  approvedAtLabel: string;
  revisionNumber: number;
};

type PublicApprovalPanelProps = {
  action: string;
  status: EstimateStatus;
  rejectedReason: string | null;
  approval: PublicApproval | null;
  /** False while viewing an older version or before the estimate was sent. */
  canDecide: boolean;
  clientName: string | null;
  clientPhone: string | null;
};

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

function statusColor(status: EstimateStatus): string {
  switch (status) {
    case "approved":
    case "completed":
      return "green";
    case "rejected":
      return "red";
    case "in_progress":
      return "indigo";
    case "viewed":
      return "cyan";
    case "sent":
      return "blue";
    default:
      return "gray";
  }
}

/**
 * The customer's one write control on the public page. It posts the same
 * route with an intent; the server validates every field, applies the status
 * transition and stores the evidence. Success closes the modal and the
 * revalidated loader replaces the buttons with the recorded outcome.
 */
export function PublicApprovalPanel({
  action,
  status,
  rejectedReason,
  approval,
  canDecide,
  clientName,
  clientPhone,
}: PublicApprovalPanelProps) {
  const fetcher = useFetcher<ApprovalActionData>();
  const [opened, setOpened] = useState(false);
  const busy = fetcher.state !== "idle";
  const result = fetcher.data;
  const approved = status === "approved" || approval !== null;

  return (
    <Paper withBorder p="md" radius="md" id="approval">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Согласование
          </Title>
          <Group gap="xs" wrap="wrap">
            <Badge color={statusColor(status)} variant="light">
              {estimateStatusLabel(status)}
            </Badge>
            {approval ? (
              <Badge color="green" variant="filled">
                Согласовано {approval.approvedAtLabel} · версия{" "}
                {approval.revisionNumber}
              </Badge>
            ) : null}
          </Group>
        </Stack>

        {approved ? (
          <Text size="sm" fw={500} data-testid="public-approval-status">
            Смета согласована{approval ? " " + approval.approvedAtLabel : ""}.
          </Text>
        ) : status === "rejected" ? (
          <Stack gap={4}>
            <Text size="sm" fw={500} data-testid="public-approval-status">
              Смета отклонена.
            </Text>
            {rejectedReason ? (
              <Text size="sm" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
                Причина: {rejectedReason}
              </Text>
            ) : null}
          </Stack>
        ) : canDecide ? (
          <Text size="sm" c="dimmed">
            Если всё подходит, согласуйте смету. Если остались вопросы —
            напишите их исполнителю. Согласование фиксирует версию сметы, дату и
            время.
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            {status === "draft"
              ? "Исполнитель ещё не отправил смету на согласование."
              : "Согласование доступно для последней версии сметы."}
          </Text>
        )}

        {canDecide && !approved && status !== "rejected" ? (
          <Group gap="sm" wrap="wrap">
            <Button
              leftSection={<IconCheck size={18} stroke={2} />}
              onClick={() => setOpened(true)}
              style={{ minHeight: 44 }}
            >
              Согласовать смету
            </Button>
            <Button
              variant="default"
              leftSection={<IconMessage size={18} stroke={2} />}
              onClick={() => setOpened(true)}
              style={{ minHeight: 44 }}
            >
              Есть вопросы
            </Button>
          </Group>
        ) : null}

        {result?.ok ? (
          <Alert color="green" title="Готово">
            {result.ok}
            {result.emailed ? " PDF-копия отправлена на почту." : ""}
          </Alert>
        ) : null}

        {result?.error && !opened ? (
          <Alert color="red" title="Не удалось">
            {result.error}
          </Alert>
        ) : null}

        <Modal
          opened={opened && !approved && status !== "rejected"}
          onClose={() => setOpened(false)}
          title="Согласование сметы"
          centered
          size="md"
        >
          <fetcher.Form method="post" action={action}>
            <Stack gap="md">
              <TextInput
                name="name"
                label="Имя"
                placeholder="Как к вам обращаться"
                required
                maxLength={APPROVAL_NAME_MAX}
                defaultValue={clientName ?? ""}
                styles={TOUCH_INPUT}
              />
              <TextInput
                name="phone"
                label="Телефон"
                placeholder="+7 900 000-00-00"
                type="tel"
                required
                defaultValue={clientPhone ?? ""}
                styles={TOUCH_INPUT}
              />
              <TextInput
                name="email"
                label="Электронная почта"
                description="Необязательно. Пришлём PDF-копию с отметкой о согласовании."
                placeholder="you@example.com"
                type="email"
                styles={TOUCH_INPUT}
              />
              <Textarea
                name="comment"
                label="Комментарий"
                description="Обязателен для вопроса или отклонения."
                autosize
                minRows={3}
                maxLength={APPROVAL_COMMENT_MAX}
              />

              <Checkbox
                name="consent"
                value="yes"
                required
                label={
                  <>
                    {ESTIMATE_APPROVAL_CONSENT_TEXT}{" "}
                    <Anchor href="/legal/privacy" target="_blank" size="sm">
                      Политика конфиденциальности
                    </Anchor>
                  </>
                }
              />

              {result?.error ? <Alert color="red">{result.error}</Alert> : null}
              {result?.ok ? (
                <Alert color="green" title="Готово">
                  {result.ok}
                </Alert>
              ) : null}

              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  name="intent"
                  value="approve"
                  loading={busy}
                  leftSection={<IconCheck size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                >
                  Согласовать
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value="question"
                  variant="default"
                  disabled={busy}
                  leftSection={<IconMessage size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                >
                  Отправить вопрос
                </Button>
                <Button
                  type="submit"
                  name="intent"
                  value="reject"
                  variant="subtle"
                  color="red"
                  disabled={busy}
                  leftSection={<IconX size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                >
                  Отклонить
                </Button>
              </Group>
            </Stack>
          </fetcher.Form>
        </Modal>
      </Stack>
    </Paper>
  );
}
