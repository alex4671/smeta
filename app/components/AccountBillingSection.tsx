import { Anchor, Badge, Button, Group, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import type {
  BillingCancellationNotice,
  BillingView,
  BillingViewActions,
} from "../lib/billing/billing-view.server";
import type { BillingPageState } from "../lib/billing/subscription.server";
import { formatRuDate } from "../lib/utils/dates";
import type { SubmissionPhase } from "../lib/utils/forms";
import { CancellationPanel } from "./CancellationPanel";
import { SavedCard } from "./SavedCard";
import { Section } from "./Section";
import { SubscriptionControls } from "./SubscriptionControls";

/** The refund row's state in the page's words: "возвращено" means it landed. */
function refundStatusLabel(status: string): string {
  if (status === "succeeded") return "возвращено";
  if (status === "pending") return "в ожидании";
  if (status === "failed") return "ошибка";

  return status;
}

type AccountBillingSectionProps = {
  billing: BillingPageState;
  view: BillingView;
  actions: BillingViewActions;
  notice: BillingCancellationNotice;
  resumeTerms: string;
  refundHistory: { id: string; amountLabel: string; status: string }[];
  submission: (intent: string) => SubmissionPhase;
};

/** The paid-plan summary the account page shows beside the billing controls. */
export function AccountBillingSection({
  billing,
  view,
  actions,
  notice,
  resumeTerms,
  refundHistory,
  submission,
}: AccountBillingSectionProps) {
  return (
    <Section
      title="Оплата"
      description="Ваш тариф, следующее списание и способ оплаты, с которого оно пройдёт."
    >
      {view.kind === "free" ? (
        <Group justify="space-between" wrap="nowrap">
          <Stack gap={2}>
            <Text size="sm" fw={500}>
              Бесплатный тариф
            </Text>
            <Text size="sm" c="dimmed">
              Платной подписки нет. Бесплатный тариф продолжает работать.
            </Text>
          </Stack>
          <Button
            component={Link}
            to="/billing"
            variant="light"
            w="fit-content"
          >
            Посмотреть тариф Про
          </Button>
        </Group>
      ) : (
        <Stack gap="sm">
          <Group gap="xs">
            <Text size="sm" fw={500}>
              {billing.plan?.name ?? "Про"}
            </Text>
            <Badge color={view.badge.color} variant="light">
              {view.badge.label}
            </Badge>
          </Group>

          {billing.plan ? (
            <Text size="sm">
              {billing.plan.priceLabel} / {billing.plan.intervalLabel}
            </Text>
          ) : null}

          <Text size="sm">
            Следующее списание:{" "}
            {billing.nextChargeAt
              ? formatRuDate(billing.nextChargeAt)
              : "не запланировано"}
          </Text>

          <SavedCard card={view.card} />

          <CancellationPanel
            notice={notice}
            canResume={actions.canResume}
            resumeTerms={resumeTerms}
            resumeVariant="light"
            submission={submission}
          />

          {refundHistory.length > 0 ? (
            <Stack gap={2}>
              {refundHistory.map((entry) => (
                <Text key={entry.id} size="sm" c="dimmed">
                  Возврат {entry.amountLabel} ·{" "}
                  {refundStatusLabel(entry.status)}
                </Text>
              ))}
            </Stack>
          ) : null}

          <SubscriptionControls actions={actions} submission={submission} />

          {view.kind === "past_due" ? (
            <Button
              component={Link}
              to="/billing#start-subscription"
              variant="light"
              w="fit-content"
            >
              Добавить новый способ оплаты
            </Button>
          ) : null}

          <Anchor component={Link} to="/billing" size="sm">
            Управлять оплатой
          </Anchor>
        </Stack>
      )}
    </Section>
  );
}
