import { Text } from "@mantine/core";

import type { BillingCardView } from "../lib/billing/subscription.server";

/** The saved-card summary shared by the account and billing pages. */
export function SavedCard({ card }: { card: BillingCardView | null }) {
  if (card?.last4) {
    return (
      <Text size="sm">
        Карта, оканчивающаяся на {card.last4}
        {card.brand ? " (" + card.brand + ")" : ""}
      </Text>
    );
  }

  if (card) {
    return (
      <Text size="sm">
        Сохранённый способ оплаты будет списан автоматически.
      </Text>
    );
  }

  return (
    <Text size="sm" c="dimmed">
      Сохранённый способ оплаты отсутствует.
    </Text>
  );
}
