import {
  Badge,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";

import type { EditorApproval } from "../../lib/estimates/editor-types";

function kindColor(kind: EditorApproval["kind"]): string {
  if (kind === "approved") return "green";
  if (kind === "rejected") return "red";
  return "blue";
}

type EstimateApprovalPanelProps = {
  approvals: EditorApproval[];
};

/**
 * The owner's proof of a customer decision. Every field the evidence captured
 * is shown: the version, the date, the observed address and user agent, and
 * the comment or rejection reason. The record is append-only, so a later
 * decision appears as a new row instead of rewriting this one.
 */
export function EstimateApprovalPanel({
  approvals,
}: EstimateApprovalPanelProps) {
  return (
    <Paper withBorder p="md" radius="md" id="estimate-approval">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Согласование заказчиком
          </Title>
          <Text size="sm" c="dimmed">
            Что заказчик сделал по публичной ссылке: версия сметы, дата, адрес и
            браузер.
          </Text>
        </Stack>

        {approvals.length === 0 ? (
          <Text size="sm" c="dimmed">
            Пока нет согласований, вопросов и отказов.
          </Text>
        ) : (
          <Stack gap="sm">
            {approvals.map((approval, index) => (
              <Stack
                key={approval.id}
                gap="xs"
                data-testid="estimate-approval-proof"
              >
                {index > 0 ? <Divider /> : null}
                <Group gap="xs" wrap="wrap">
                  <Badge color={kindColor(approval.kind)} variant="light">
                    {approval.kindLabel}
                  </Badge>
                  <Badge color="gray" variant="light">
                    Версия {approval.revisionNumber}
                  </Badge>
                  <Badge
                    color="blue"
                    variant="light"
                    data-testid="approval-variant"
                  >
                    Вариант: {approval.variantLabel}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    {approval.createdAtLabel}
                  </Text>
                </Group>

                <Text size="sm">
                  {approval.name} · {approval.phone}
                  {approval.email ? " · " + approval.email : ""}
                </Text>

                {approval.comment ? (
                  <Text
                    size="sm"
                    c="dimmed"
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    {approval.comment}
                  </Text>
                ) : null}

                <Stack gap={2}>
                  {approval.ipAddress && approval.ipAddress !== "unknown" ? (
                    <Text
                      size="xs"
                      c="dimmed"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      IP: {approval.ipAddress}
                    </Text>
                  ) : null}
                  <Text
                    size="xs"
                    c="dimmed"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    User-Agent: {approval.userAgent ?? "не передан"}
                  </Text>
                  <Text size="xs" c="dimmed">
                    Согласие: версия {approval.consentVersion}
                  </Text>
                </Stack>
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
