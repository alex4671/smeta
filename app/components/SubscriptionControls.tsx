import { Button, Group } from "@mantine/core";
import { Form } from "react-router";

import type { BillingViewActions } from "../lib/billing/billing-view.server";
import type { SubmissionPhase } from "../lib/utils/forms";

/**
 * The cancellation and card controls both billing pages render: one form per
 * intent, and each button reads its own intent's submission phase.
 */
export function SubscriptionControls({
  actions,
  submission,
}: {
  actions: BillingViewActions;
  submission: (intent: string) => SubmissionPhase;
}) {
  if (
    !actions.canCancelNow &&
    !actions.canCancelAtPeriodEnd &&
    !actions.canRemoveCard
  ) {
    return null;
  }

  return (
    <Group>
      {actions.canCancelAtPeriodEnd ? (
        <Form method="post">
          <input type="hidden" name="intent" value="cancel-at-period-end" />
          <Button
            type="submit"
            variant="light"
            loading={submission("cancel-at-period-end").phase === "submitting"}
          >
            Отменить в конце периода
          </Button>
        </Form>
      ) : null}

      {actions.canCancelNow ? (
        <Form method="post">
          <input type="hidden" name="intent" value="cancel-now" />
          <Button
            type="submit"
            variant="light"
            color="orange"
            loading={submission("cancel-now").phase === "submitting"}
          >
            Отменить сейчас с возвратом
          </Button>
        </Form>
      ) : null}

      {actions.canRemoveCard ? (
        <Form method="post">
          <input type="hidden" name="intent" value="remove-card" />
          <Button
            type="submit"
            variant="light"
            color="red"
            loading={submission("remove-card").phase === "submitting"}
          >
            Удалить способ оплаты
          </Button>
        </Form>
      ) : null}
    </Group>
  );
}
