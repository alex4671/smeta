import {
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";

import type { Locale } from "../../lib/i18n/locale";
import { t } from "../../lib/i18n/messages";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type PaymentMilestoneView = {
  id: string;
  kindLabel: string;
  amountLabel: string;
  paidLabel: string;
  remainingLabel: string;
  remainingMinor: number;
  dueDateLabel: string;
  status: string;
  statusLabel: string;
  pending: boolean;
};

type SelectedPaymentView = {
  id: string;
  amountLabel: string;
  status: string;
  statusLabel: string;
  paidAtLabel: string;
  refundedLabel: string | null;
};

type Props = {
  action: string;
  locale: Locale;
  enabled: boolean;
  configError: string | null;
  payerEmailRequired: boolean;
  methodLabels: { card: string; sbp: string };
  totalLabel: string;
  receivedLabel: string;
  debtLabel: string;
  milestones: PaymentMilestoneView[];
  selectedPayment: SelectedPaymentView | null;
};

function statusColor(status: string): string {
  switch (status) {
    case "paid":
      return "green";
    case "partial":
      return "blue";
    case "overdue":
      return "red";
    default:
      return "yellow";
  }
}

function selectedColor(status: string): string {
  switch (status) {
    case "succeeded":
      return "green";
    case "refunded":
      return "orange";
    case "failed":
      return "red";
    default:
      return "yellow";
  }
}

function selectedMessage(locale: Locale, payment: SelectedPaymentView): string {
  switch (payment.status) {
    case "succeeded":
      return t(locale, "payment.statusSucceeded", {
        amount: payment.amountLabel,
      });
    case "refunded":
      return t(locale, "payment.statusRefunded", {
        amount: payment.amountLabel,
      });
    case "failed":
      return t(locale, "payment.statusFailed");
    default:
      return t(locale, "payment.statusPending", {
        amount: payment.amountLabel,
      });
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap={2}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text fw={700} size="lg" style={{ overflowWrap: "anywhere" }}>
          {value}
        </Text>
      </Stack>
    </Paper>
  );
}

/**
 * The customer's payment panel. The stage list and the totals are the same
 * derived numbers the owner sees; the server rebuilds the remaining amount on
 * submit, so the amount field can only ask for less, never for more.
 */
export function PublicPaymentPanel({
  action,
  locale,
  enabled,
  configError,
  payerEmailRequired,
  methodLabels,
  totalLabel,
  receivedLabel,
  debtLabel,
  milestones,
  selectedPayment,
}: Props) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="public-payments">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            {t(locale, "payment.title")}
          </Title>
          <Text size="sm" c="dimmed">
            {t(locale, "payment.hint")}
          </Text>
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Stat label={t(locale, "payment.total")} value={totalLabel} />
          <Stat label={t(locale, "payment.paid")} value={receivedLabel} />
          <Stat label={t(locale, "payment.remaining")} value={debtLabel} />
        </SimpleGrid>

        {selectedPayment ? (
          <Alert
            color={selectedColor(selectedPayment.status)}
            title={selectedPayment.statusLabel}
            data-testid="public-payment-status"
          >
            <Stack gap={2}>
              <Text size="sm">{selectedMessage(locale, selectedPayment)}</Text>
              <Text size="xs" c="dimmed">
                {selectedPayment.paidAtLabel}
                {selectedPayment.refundedLabel
                  ? t(locale, "payment.refunded", {
                      amount: selectedPayment.refundedLabel,
                    })
                  : ""}
              </Text>
            </Stack>
          </Alert>
        ) : null}

        {!enabled ? (
          <Alert color="yellow" title={t(locale, "payment.unavailableTitle")}>
            {configError ?? t(locale, "payment.unavailableDefault")}
          </Alert>
        ) : null}

        <Divider />

        {milestones.length === 0 ? (
          enabled ? (
            <Text size="sm" c="dimmed">
              {t(locale, "payment.noMilestones")}
            </Text>
          ) : null
        ) : (
          milestones.map((milestone) => (
            <Paper
              key={milestone.id}
              withBorder
              p="sm"
              radius="md"
              data-testid="public-payment-milestone"
            >
              <Stack gap="sm">
                <Group justify="space-between" gap="sm" wrap="wrap">
                  <Group gap="xs" wrap="wrap">
                    <Badge variant="light">{milestone.kindLabel}</Badge>
                    <Badge
                      color={statusColor(milestone.status)}
                      variant="light"
                    >
                      {milestone.statusLabel}
                    </Badge>
                    {milestone.pending ? (
                      <Badge color="yellow" variant="light">
                        {t(locale, "payment.pending")}
                      </Badge>
                    ) : null}
                  </Group>
                  <Text fw={700}>{milestone.amountLabel}</Text>
                </Group>
                <Text size="xs" c="dimmed">
                  {t(locale, "payment.due", {
                    date: milestone.dueDateLabel,
                    paid: milestone.paidLabel,
                    left: milestone.remainingLabel,
                  })}
                </Text>

                {enabled &&
                milestone.remainingMinor > 0 &&
                !milestone.pending ? (
                  <form method="post" action={action}>
                    <input type="hidden" name="intent" value="pay" />
                    <input
                      type="hidden"
                      name="milestoneId"
                      value={milestone.id}
                    />
                    <Stack gap="sm">
                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                        <TextInput
                          label={t(locale, "payment.amountLabel")}
                          name="amount"
                          inputMode="decimal"
                          placeholder={milestone.remainingLabel}
                          description={t(locale, "payment.amountHint", {
                            left: milestone.remainingLabel,
                          })}
                          styles={TOUCH_INPUT}
                        />
                        <TextInput
                          label={t(locale, "payment.emailLabel")}
                          name="email"
                          type="email"
                          autoComplete="email"
                          required={payerEmailRequired}
                          description={
                            payerEmailRequired
                              ? t(locale, "payment.emailRequired")
                              : t(locale, "payment.emailOptional")
                          }
                          styles={TOUCH_INPUT}
                        />
                      </SimpleGrid>
                      <Group gap="sm" wrap="wrap">
                        <Button
                          type="submit"
                          name="method"
                          value="card"
                          style={{ minHeight: 44 }}
                        >
                          {methodLabels.card}
                        </Button>
                        <Button
                          type="submit"
                          name="method"
                          value="sbp"
                          variant="default"
                          style={{ minHeight: 44 }}
                        >
                          {methodLabels.sbp}
                        </Button>
                      </Group>
                    </Stack>
                  </form>
                ) : null}
              </Stack>
            </Paper>
          ))
        )}

        {enabled ? (
          <Text size="xs" c="dimmed">
            {t(locale, "payment.providerNote")}
          </Text>
        ) : null}
      </Stack>
    </Paper>
  );
}
