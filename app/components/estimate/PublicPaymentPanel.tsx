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

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type PaymentMilestoneView = {
  id: string;
  kindLabel: string;
  amountLabel: string;
  paidLabel: string;
  remainingLabel: string;
  remainingMinor: number;
  dueDateLabel: string;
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
    case "Оплачен":
      return "green";
    case "Оплачен частично":
      return "blue";
    case "Просрочен":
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

function selectedMessage(payment: SelectedPaymentView): string {
  switch (payment.status) {
    case "succeeded":
      return (
        "Оплата " +
        payment.amountLabel +
        " получена. Чек придёт на указанный email."
      );
    case "refunded":
      return "Возврат по платежу " + payment.amountLabel + " оформлен.";
    case "failed":
      return "Платёж не прошёл. Можно попробовать другой этап или способ.";
    default:
      return (
        "Платёж " +
        payment.amountLabel +
        " ожидает подтверждения. Обновите страницу через минуту."
      );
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
            Оплата
          </Title>
          <Text size="sm" c="dimmed">
            Аванс и этапы работы. Оплатить можно весь этап или его часть — на
            карту или через СБП, без регистрации.
          </Text>
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Stat label="Смета" value={totalLabel} />
          <Stat label="Оплачено" value={receivedLabel} />
          <Stat label="Остаток" value={debtLabel} />
        </SimpleGrid>

        {selectedPayment ? (
          <Alert
            color={selectedColor(selectedPayment.status)}
            title={selectedPayment.statusLabel}
            data-testid="public-payment-status"
          >
            <Stack gap={2}>
              <Text size="sm">{selectedMessage(selectedPayment)}</Text>
              <Text size="xs" c="dimmed">
                {selectedPayment.paidAtLabel}
                {selectedPayment.refundedLabel
                  ? " · возвращено " + selectedPayment.refundedLabel
                  : ""}
              </Text>
            </Stack>
          </Alert>
        ) : null}

        {!enabled ? (
          <Alert color="yellow" title="Онлайн-оплата пока недоступна">
            {configError ??
              "Исполнитель ещё не включил приём оплаты по этой смете. Свяжитесь с ним по телефону."}
          </Alert>
        ) : null}

        <Divider />

        {milestones.length === 0 ? (
          <Text size="sm" c="dimmed">
            Исполнитель ещё не добавил этапы оплаты. Загляните позже.
          </Text>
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
                      color={statusColor(milestone.statusLabel)}
                      variant="light"
                    >
                      {milestone.statusLabel}
                    </Badge>
                    {milestone.pending ? (
                      <Badge color="yellow" variant="light">
                        Ожидает подтверждения
                      </Badge>
                    ) : null}
                  </Group>
                  <Text fw={700}>{milestone.amountLabel}</Text>
                </Group>
                <Text size="xs" c="dimmed">
                  Ожидается {milestone.dueDateLabel} · оплачено{" "}
                  {milestone.paidLabel} · осталось {milestone.remainingLabel}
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
                          label="Сумма к оплате"
                          name="amount"
                          inputMode="decimal"
                          placeholder={milestone.remainingLabel}
                          description={
                            "Можно меньше остатка: " + milestone.remainingLabel
                          }
                          styles={TOUCH_INPUT}
                        />
                        <TextInput
                          label="Email для чека"
                          name="email"
                          type="email"
                          autoComplete="email"
                          required={payerEmailRequired}
                          description={
                            payerEmailRequired
                              ? "Обязателен: на него придёт чек."
                              : "Необязателен, если нужен чек."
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

        <Text size="xs" c="dimmed">
          Оплата принимается ЮKassa. Данные карты вводятся на защищённой
          странице провайдера и не попадают в сервис.
        </Text>
      </Stack>
    </Paper>
  );
}
