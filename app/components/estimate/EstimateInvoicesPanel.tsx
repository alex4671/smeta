import {
  Badge,
  Button,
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
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { Notification } from "../Notification";
import { PlanFeatureNotice } from "../PlanFeatureNotice";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

export type InvoiceListItem = {
  id: string;
  number: string;
  documentDateLabel: string;
  amountLabel: string;
  purpose: string;
  status: string;
  statusLabel: string;
  revisionNumber: number | null;
  pdfHref: string;
  canCancel: boolean;
};

type RevisionOption = {
  id: string;
  number: number;
  note: string;
};

type Props = {
  action: string;
  /** False on a plan without the money cycle; issued invoices stay readable. */
  allowed: boolean;
  invoices: InvoiceListItem[];
  revisions: RevisionOption[];
  todayInput: string;
  defaultPurpose: string;
};

function statusColor(status: string): string {
  switch (status) {
    case "paid":
      return "green";
    case "canceled":
      return "red";
    default:
      return "blue";
  }
}

function revisionLabel(revision: RevisionOption): string {
  return revision.note.length > 0
    ? "Версия №" + revision.number + " — " + revision.note
    : "Версия №" + revision.number;
}

export function EstimateInvoicesPanel({
  action,
  allowed,
  invoices,
  revisions,
  todayInput,
  defaultPurpose,
}: Props) {
  const fetcher = useFetcher<EditorActionData>();
  const error = fetcher.data?.error;

  return (
    <Paper withBorder p="md" radius="md" data-testid="invoices-panel">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Счета на оплату
          </Title>
          <Text size="sm" c="dimmed">
            Счёт берёт сумму из сметы или выбранной версии и печатает реквизиты
            исполнителя. QR ведёт на страницу сметы: там заказчик может
            проверить документ и оплатить этап онлайн, если настроен график
            платежей.
          </Text>
        </Stack>

        {allowed ? null : <PlanFeatureNotice feature="payments" />}

        {error ? (
          <Notification
            type="error"
            title="Счёт не выставлен"
            message={error}
            resetKey={fetcher.data}
          />
        ) : null}

        {allowed ? (
          <fetcher.Form method="post" action={action}>
            <input type="hidden" name="intent" value="issue-invoice" />
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Дата счёта"
                  name="documentDate"
                  type="date"
                  defaultValue={todayInput}
                  required
                  styles={TOUCH_INPUT}
                />
                <NativeSelect
                  label="Источник"
                  name="revisionId"
                  defaultValue=""
                  data={[
                    { value: "", label: "Текущая смета" },
                    ...revisions.map((revision) => ({
                      value: revision.id,
                      label: revisionLabel(revision),
                    })),
                  ]}
                  styles={TOUCH_INPUT}
                />
              </SimpleGrid>
              <Textarea
                label="Назначение платежа"
                name="purpose"
                defaultValue={defaultPurpose}
                autosize
                minRows={2}
                maxRows={4}
                maxLength={500}
                styles={TOUCH_INPUT}
              />
              <Group>
                <Button
                  type="submit"
                  loading={fetcher.state !== "idle"}
                  style={{ minHeight: 44 }}
                >
                  Выставить счёт
                </Button>
              </Group>
            </Stack>
          </fetcher.Form>
        ) : null}

        <Divider />

        <Group justify="space-between" gap="sm" wrap="wrap">
          <Title order={3} size="h6">
            Выставленные счета
          </Title>
          <Text size="xs" c="dimmed">
            Всего: {invoices.length}
          </Text>
        </Group>

        {invoices.length === 0 ? (
          <Text size="sm" c="dimmed">
            Счетов пока нет. Первый счёт получит номер вида СЧ-2026-0001.
          </Text>
        ) : (
          invoices.map((invoice) => (
            <Paper
              key={invoice.id}
              withBorder
              p="sm"
              radius="md"
              data-testid="invoice-row"
            >
              <Stack gap="sm">
                <Group justify="space-between" gap="sm" wrap="wrap">
                  <Group gap="xs" wrap="wrap">
                    <Text fw={700} data-testid="invoice-number">
                      {invoice.number}
                    </Text>
                    <Badge
                      color={statusColor(invoice.status)}
                      variant="light"
                      data-testid="invoice-status"
                    >
                      {invoice.statusLabel}
                    </Badge>
                  </Group>
                  <Text fw={600}>{invoice.amountLabel}</Text>
                </Group>
                <Text size="sm" c="dimmed">
                  {invoice.documentDateLabel}
                  {invoice.revisionNumber
                    ? " · версия №" + invoice.revisionNumber
                    : ""}
                </Text>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {invoice.purpose}
                </Text>
                <Group gap="sm" wrap="wrap">
                  <Button
                    component="a"
                    href={invoice.pdfHref}
                    variant="default"
                    style={{ minHeight: 44 }}
                  >
                    Скачать счёт
                  </Button>
                  {allowed && invoice.canCancel ? (
                    <fetcher.Form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="cancel-invoice"
                      />
                      <input
                        type="hidden"
                        name="invoiceId"
                        value={invoice.id}
                      />
                      <Button
                        type="submit"
                        color="red"
                        variant="subtle"
                        style={{ minHeight: 44 }}
                      >
                        Отменить счёт
                      </Button>
                    </fetcher.Form>
                  ) : null}
                </Group>
              </Stack>
            </Paper>
          ))
        )}
      </Stack>
    </Paper>
  );
}
