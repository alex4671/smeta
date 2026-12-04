import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Divider,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { useEffect, useRef } from "react";
import { Form, useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { Notification } from "../Notification";
import { PlanFeatureNotice } from "../PlanFeatureNotice";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type MilestoneView = {
  id: string;
  kind: string;
  kindLabel: string;
  amountInput: string;
  amountLabel: string;
  dueDateInput: string;
  dueDateLabel: string;
  status: string;
  derivedStatus: string;
  statusLabel: string;
  allocatedLabel: string;
  remainingLabel: string;
};

type PaymentView = {
  id: string;
  amountInput: string;
  amountLabel: string;
  paidAtInput: string;
  paidAtLabel: string;
  method: string;
  methodLabel: string;
  status: string;
  statusLabel: string;
  comment: string;
  refundedLabel: string | null;
  refundableInput: string;
  canRefund: boolean;
};

type RefundView = {
  id: string;
  amountLabel: string;
  statusLabel: string;
  createdAtLabel: string;
};

type SummaryView = {
  receivedLabel: string;
  expectedLabel: string;
  overdueLabel: string;
  debtLabel: string;
  scheduledLabel: string;
  totalLabel: string;
  allocatedLabel: string;
  overpaymentLabel: string | null;
  discrepancyLabel: string | null;
  discrepancyKind: "over" | "under";
};

type Props = {
  action: string;
  /** False on a plan without the money cycle; rows stay readable. */
  allowed: boolean;
  milestones: MilestoneView[];
  payments: PaymentView[];
  refunds: RefundView[];
  summary: SummaryView;
  todayInput: string;
};

const KIND_OPTIONS = [
  { value: "advance", label: "Аванс" },
  { value: "stage", label: "Этап" },
  { value: "final", label: "Остаток" },
];

const STATUS_OPTIONS = [
  { value: "planned", label: "Ожидается" },
  { value: "canceled", label: "Отменён" },
];

const METHOD_OPTIONS = [
  { value: "transfer", label: "Перевод" },
  { value: "cash", label: "Наличные" },
  { value: "other", label: "Другое" },
];

function statusColor(status: string): string {
  switch (status) {
    case "paid":
      return "green";
    case "partial":
      return "blue";
    case "overdue":
      return "red";
    case "canceled":
      return "gray";
    default:
      return "yellow";
  }
}

function paymentColor(status: string): string {
  switch (status) {
    case "succeeded":
      return "green";
    case "failed":
      return "red";
    case "refunded":
      return "orange";
    default:
      return "yellow";
  }
}

function Stat({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap={2}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text fw={700} size="lg" style={{ overflowWrap: "anywhere" }}>
          <span data-testid={testId}>{value}</span>
        </Text>
      </Stack>
    </Paper>
  );
}

function NewMilestoneForm({ action }: { action: string }) {
  const fetcher = useFetcher<EditorActionData>();
  const formRef = useRef<HTMLFormElement>(null);
  const error = fetcher.data?.error;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      formRef.current?.reset();
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Title order={3} size="h6">
          Новый этап
        </Title>
        {error ? (
          <Notification
            type="error"
            title="Этап не добавлен"
            message={error}
            resetKey={fetcher.data}
          />
        ) : null}
        <form
          ref={formRef}
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            if (formRef.current)
              fetcher.submit(formRef.current, { method: "post" });
          }}
        >
          <input type="hidden" name="intent" value="add-milestone" />
          <input type="hidden" name="status" value="planned" />
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <NativeSelect
              label="Вид этапа"
              name="kind"
              defaultValue="stage"
              data={KIND_OPTIONS}
              styles={TOUCH_INPUT}
            />
            <TextInput
              label="Сумма этапа"
              name="amount"
              inputMode="decimal"
              placeholder="0"
              required
              styles={TOUCH_INPUT}
            />
            <TextInput
              label="Дата ожидания этапа"
              name="dueDate"
              type="date"
              required
              styles={TOUCH_INPUT}
            />
          </SimpleGrid>
          <Group mt="sm">
            <Button
              type="submit"
              loading={fetcher.state !== "idle"}
              style={{ minHeight: 44 }}
            >
              Добавить этап оплаты
            </Button>
          </Group>
        </form>
      </Stack>
    </Paper>
  );
}

function NewPaymentForm({
  action,
  todayInput,
}: {
  action: string;
  todayInput: string;
}) {
  const fetcher = useFetcher<EditorActionData>();
  const formRef = useRef<HTMLFormElement>(null);
  const error = fetcher.data?.error;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      formRef.current?.reset();
      if (formRef.current) {
        const paidAt = formRef.current.querySelector<HTMLInputElement>(
          'input[name="paidAt"]',
        );

        if (paidAt) paidAt.value = todayInput;
      }
    }
  }, [fetcher.state, fetcher.data, todayInput]);

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Title order={3} size="h6">
          Записать платёж
        </Title>
        <Text size="sm" c="dimmed">
          Сумма, дата, способ и комментарий. Онлайн-оплату заказчик делает сам
          по публичной ссылке; здесь она появляется автоматически.
        </Text>
        {error ? (
          <Notification
            type="error"
            title="Платёж не записан"
            message={error}
            resetKey={fetcher.data}
          />
        ) : null}
        <form
          ref={formRef}
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            if (formRef.current)
              fetcher.submit(formRef.current, { method: "post" });
          }}
        >
          <input type="hidden" name="intent" value="add-payment" />
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Сумма платежа"
              name="amount"
              inputMode="decimal"
              placeholder="0"
              required
              styles={TOUCH_INPUT}
            />
            <TextInput
              label="Дата платежа"
              name="paidAt"
              type="date"
              defaultValue={todayInput}
              required
              styles={TOUCH_INPUT}
            />
            <NativeSelect
              label="Способ"
              name="method"
              defaultValue="transfer"
              data={METHOD_OPTIONS}
              styles={TOUCH_INPUT}
            />
            <Textarea
              label="Комментарий"
              name="comment"
              autosize
              minRows={1}
              maxRows={3}
              styles={TOUCH_INPUT}
            />
          </SimpleGrid>
          <Checkbox
            mt="sm"
            name="allowOverpayment"
            value="1"
            label="Переплата разрешена"
            description="Без этой отметки платёж больше остатка не запишется."
          />
          <Group mt="sm">
            <Button
              type="submit"
              loading={fetcher.state !== "idle"}
              style={{ minHeight: 44 }}
            >
              Записать платёж
            </Button>
          </Group>
        </form>
      </Stack>
    </Paper>
  );
}

export function EstimatePaymentsPanel({
  action,
  allowed,
  milestones,
  payments,
  refunds,
  summary,
  todayInput,
}: Props) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="payments-panel">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            График платежей
          </Title>
          <Text size="sm" c="dimmed">
            Аванс, этапы и остаток с датами ожидания. Просрочка и долг считаются
            из дат и записанных платежей, поэтому отдельной отметки нет.
          </Text>
        </Stack>

        {allowed ? null : <PlanFeatureNotice feature="payments" />}

        <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
          <Stat
            label="Получено"
            value={summary.receivedLabel}
            testId="payments-received"
          />
          <Stat
            label="Ожидается"
            value={summary.expectedLabel}
            testId="payments-expected"
          />
          <Stat
            label="Просрочено"
            value={summary.overdueLabel}
            testId="payments-overdue"
          />
          <Stat
            label="Остаток долга"
            value={summary.debtLabel}
            testId="payments-debt"
          />
        </SimpleGrid>

        <Text size="xs" c="dimmed">
          План: {summary.scheduledLabel} из {summary.totalLabel} по смете.
          Зачтено по этапам: {summary.allocatedLabel}.
        </Text>

        {summary.overpaymentLabel ? (
          <Alert color="orange" title="Переплата">
            Получено больше суммы сметы на {summary.overpaymentLabel}. Долг
            показан как ноль, переплата видна отдельно.
          </Alert>
        ) : null}

        {summary.discrepancyLabel ? (
          <Alert color="yellow" title="График и смета расходятся">
            {summary.discrepancyKind === "over"
              ? "Сумма этапов больше сметы на "
              : "Сумма этапов меньше сметы на "}
            {summary.discrepancyLabel}. Это не блокирует работу: смета и график
            живут отдельно.
          </Alert>
        ) : null}

        <Divider />

        <Stack gap="sm">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Title order={3} size="h6">
              Этапы
            </Title>
            <Text size="xs" c="dimmed">
              Всего: {milestones.length}
            </Text>
          </Group>

          {milestones.length === 0 ? (
            <Text size="sm" c="dimmed">
              Этапов пока нет. Добавьте аванс, этапы и остаток — график может не
              совпадать со сметой.
            </Text>
          ) : (
            milestones.map((milestone) => (
              <Paper
                key={milestone.id}
                withBorder
                p="sm"
                radius="md"
                data-testid="milestone-row"
              >
                <Stack gap="sm">
                  <Group justify="space-between" gap="sm" wrap="wrap">
                    <Group gap="xs" wrap="wrap">
                      <Badge variant="light">{milestone.kindLabel}</Badge>
                      <Badge
                        color={statusColor(milestone.derivedStatus)}
                        variant="light"
                        data-testid="milestone-status"
                      >
                        {milestone.statusLabel}
                      </Badge>
                    </Group>
                    <Text fw={600}>{milestone.amountLabel}</Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    Ожидается {milestone.dueDateLabel} · зачтено{" "}
                    {milestone.allocatedLabel} · осталось{" "}
                    {milestone.remainingLabel}
                  </Text>

                  {allowed ? (
                    <Form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="save-milestone"
                      />
                      <input
                        type="hidden"
                        name="milestoneId"
                        value={milestone.id}
                      />
                      <Stack gap="sm">
                        <SimpleGrid
                          cols={{ base: 1, sm: 2, md: 4 }}
                          spacing="sm"
                        >
                          <NativeSelect
                            label="Вид"
                            name="kind"
                            defaultValue={milestone.kind}
                            data={KIND_OPTIONS}
                            styles={TOUCH_INPUT}
                          />
                          <TextInput
                            label="Сумма"
                            name="amount"
                            inputMode="decimal"
                            defaultValue={milestone.amountInput}
                            required
                            styles={TOUCH_INPUT}
                          />
                          <TextInput
                            label="Дата ожидания"
                            name="dueDate"
                            type="date"
                            defaultValue={milestone.dueDateInput}
                            required
                            styles={TOUCH_INPUT}
                          />
                          <NativeSelect
                            label="Статус"
                            name="status"
                            defaultValue={milestone.status}
                            data={STATUS_OPTIONS}
                            styles={TOUCH_INPUT}
                          />
                        </SimpleGrid>
                        <Group gap="sm" wrap="wrap">
                          <Button
                            type="submit"
                            variant="default"
                            style={{ minHeight: 44 }}
                          >
                            Сохранить этап
                          </Button>
                        </Group>
                      </Stack>
                    </Form>
                  ) : null}

                  {allowed ? (
                    <Form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="delete-milestone"
                      />
                      <input
                        type="hidden"
                        name="milestoneId"
                        value={milestone.id}
                      />
                      <Button
                        type="submit"
                        color="red"
                        variant="subtle"
                        style={{ minHeight: 44 }}
                      >
                        Удалить этап
                      </Button>
                    </Form>
                  ) : null}
                </Stack>
              </Paper>
            ))
          )}

          {allowed ? <NewMilestoneForm action={action} /> : null}
        </Stack>

        <Divider />

        <Stack gap="sm">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Title order={3} size="h6">
              Платежи
            </Title>
            <Text size="xs" c="dimmed">
              Всего: {payments.length}
            </Text>
          </Group>

          {payments.length === 0 ? (
            <Text size="sm" c="dimmed">
              Платежей пока нет. Записанный платёж сразу уменьшит долг.
            </Text>
          ) : (
            payments.map((payment) => (
              <Paper
                key={payment.id}
                withBorder
                p="sm"
                radius="md"
                data-testid="payment-row"
              >
                <Stack gap={4}>
                  <Group justify="space-between" gap="sm" wrap="wrap">
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600}>{payment.amountLabel}</Text>
                      <Badge
                        color={paymentColor(payment.status)}
                        variant="light"
                      >
                        {payment.statusLabel}
                      </Badge>
                    </Group>
                    <Text size="sm" c="dimmed">
                      {payment.paidAtLabel} · {payment.methodLabel}
                    </Text>
                  </Group>
                  {payment.comment ? (
                    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                      {payment.comment}
                    </Text>
                  ) : null}
                  {payment.refundedLabel ? (
                    <Text size="xs" c="orange">
                      Возвращено: {payment.refundedLabel}
                    </Text>
                  ) : null}

                  {allowed && payment.canRefund ? (
                    <Form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="refund-payment"
                      />
                      <input
                        type="hidden"
                        name="paymentId"
                        value={payment.id}
                      />
                      <Stack gap="sm">
                        <TextInput
                          label="Сумма возврата"
                          name="amount"
                          inputMode="decimal"
                          defaultValue={payment.refundableInput}
                          styles={TOUCH_INPUT}
                        />
                        <TextInput
                          label="Причина возврата"
                          name="reason"
                          styles={TOUCH_INPUT}
                        />
                        <Group>
                          <Button
                            type="submit"
                            color="orange"
                            variant="light"
                            style={{ minHeight: 44 }}
                          >
                            Оформить возврат
                          </Button>
                        </Group>
                      </Stack>
                    </Form>
                  ) : null}

                  {allowed ? (
                    payment.method === "online" ? (
                      <Text size="xs" c="dimmed">
                        Онлайн-платёж нельзя удалить: верните деньги через
                        возврат.
                      </Text>
                    ) : (
                      <Form method="post" action={action}>
                        <input
                          type="hidden"
                          name="intent"
                          value="delete-payment"
                        />
                        <input
                          type="hidden"
                          name="paymentId"
                          value={payment.id}
                        />
                        <Button
                          type="submit"
                          color="red"
                          variant="subtle"
                          style={{ minHeight: 44 }}
                        >
                          Удалить платёж
                        </Button>
                      </Form>
                    )
                  ) : null}
                </Stack>
              </Paper>
            ))
          )}

          {refunds.length > 0 ? (
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                Возвраты
              </Text>
              {refunds.map((refund) => (
                <Group
                  key={refund.id}
                  justify="space-between"
                  gap="sm"
                  wrap="wrap"
                >
                  <Text size="sm">{refund.amountLabel}</Text>
                  <Text size="xs" c="dimmed">
                    {refund.createdAtLabel} · {refund.statusLabel}
                  </Text>
                </Group>
              ))}
            </Stack>
          ) : null}

          {allowed ? (
            <NewPaymentForm action={action} todayInput={todayInput} />
          ) : null}
        </Stack>
      </Stack>
    </Paper>
  );
}
