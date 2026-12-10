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

import { type EstimateStatus } from "../../lib/estimates/status";
import {
  APPROVAL_COMMENT_MAX,
  APPROVAL_NAME_MAX,
} from "../../lib/estimates/approval";
import { localizedEstimateStatus } from "../../lib/i18n/domain";
import type { Locale } from "../../lib/i18n/locale";
import { t } from "../../lib/i18n/messages";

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
  locale: Locale;
  /** False when the contractor's plan has no approval capability. */
  enabled: boolean;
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
  locale,
  enabled,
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
            {t(locale, "approval.title")}
          </Title>
          <Group gap="xs" wrap="wrap">
            <Badge color={statusColor(status)} variant="light">
              {localizedEstimateStatus(locale, status)}
            </Badge>
            {approval ? (
              <Badge color="green" variant="filled">
                {t(locale, "approval.approvedBadge", {
                  date: approval.approvedAtLabel,
                  revision: approval.revisionNumber,
                })}
              </Badge>
            ) : null}
          </Group>
        </Stack>

        {!enabled ? (
          <Text size="sm" c="dimmed" data-testid="public-approval-unavailable">
            {t(locale, "approval.unavailable")}
          </Text>
        ) : approved ? (
          <Text size="sm" fw={500} data-testid="public-approval-status">
            {approval
              ? t(locale, "approval.approvedWithDate", {
                  date: approval.approvedAtLabel,
                })
              : t(locale, "approval.approvedNoDate")}
          </Text>
        ) : status === "rejected" ? (
          <Stack gap={4}>
            <Text size="sm" fw={500} data-testid="public-approval-status">
              {t(locale, "approval.rejected")}
            </Text>
            {rejectedReason ? (
              <Text size="sm" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
                {t(locale, "approval.reason", { reason: rejectedReason })}
              </Text>
            ) : null}
          </Stack>
        ) : canDecide ? (
          <Text size="sm" c="dimmed">
            {t(locale, "approval.hint")}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            {status === "draft"
              ? t(locale, "approval.notSent")
              : t(locale, "approval.latestOnly")}
          </Text>
        )}

        {enabled && canDecide && !approved && status !== "rejected" ? (
          <Group gap="sm" wrap="wrap">
            <Button
              leftSection={<IconCheck size={18} stroke={2} />}
              onClick={() => setOpened(true)}
              style={{ minHeight: 44 }}
            >
              {t(locale, "approval.approveEstimate")}
            </Button>
            <Button
              variant="default"
              leftSection={<IconMessage size={18} stroke={2} />}
              onClick={() => setOpened(true)}
              style={{ minHeight: 44 }}
            >
              {t(locale, "approval.haveQuestions")}
            </Button>
          </Group>
        ) : null}

        {result?.ok ? (
          <Alert color="green" title={t(locale, "approval.done")}>
            {result.ok}
            {result.emailed ? t(locale, "approval.emailed") : ""}
          </Alert>
        ) : null}

        {result?.error && !opened ? (
          <Alert color="red" title={t(locale, "approval.failed")}>
            {result.error}
          </Alert>
        ) : null}

        <Modal
          opened={enabled && opened && !approved && status !== "rejected"}
          onClose={() => setOpened(false)}
          title={t(locale, "approval.modalTitle")}
          centered
          size="md"
        >
          <fetcher.Form method="post" action={action}>
            <Stack gap="md">
              <TextInput
                name="name"
                label={t(locale, "approval.nameLabel")}
                placeholder={t(locale, "approval.namePlaceholder")}
                required
                maxLength={APPROVAL_NAME_MAX}
                defaultValue={clientName ?? ""}
                styles={TOUCH_INPUT}
              />
              <TextInput
                name="phone"
                label={t(locale, "approval.phoneLabel")}
                placeholder="+7 900 000-00-00"
                type="tel"
                required
                defaultValue={clientPhone ?? ""}
                styles={TOUCH_INPUT}
              />
              <TextInput
                name="email"
                label={t(locale, "approval.emailLabel")}
                description={t(locale, "approval.emailHint")}
                placeholder="you@example.com"
                type="email"
                styles={TOUCH_INPUT}
              />
              <Textarea
                name="comment"
                label={t(locale, "approval.commentLabel")}
                description={t(locale, "approval.commentHint")}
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
                <Alert color="green" title={t(locale, "approval.done")}>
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
                  {t(locale, "approval.submitApprove")}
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
                  {t(locale, "approval.submitQuestion")}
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
                  {t(locale, "approval.submitReject")}
                </Button>
              </Group>
            </Stack>
          </fetcher.Form>
        </Modal>
      </Stack>
    </Paper>
  );
}
