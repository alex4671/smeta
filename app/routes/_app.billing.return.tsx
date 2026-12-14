import { Alert, Anchor, Badge, Group, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_app.billing.return";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireSession } from "../lib/auth/session.server";
import { applyProviderPayment } from "../lib/billing/activation.server";
import {
  checkoutReturnView,
  type CheckoutReturnDecision,
  type CheckoutReturnView,
} from "../lib/billing/checkout-return-view.server";
import { getPayment, GatewayError } from "../lib/billing/gateway.server";
import { getRefundForPayment } from "../lib/billing/refunds.server";
import { formatRub, getPlan } from "../lib/billing/plans.server";
import { formatRuDate } from "../lib/utils/dates";
import { getPaymentForUser } from "../lib/billing/subscription.server";

export function meta() {
  return [
    { title: "Результат оплаты – Смета" },
    {
      name: "description",
      content: "Результат оплаты подписки",
    },
  ];
}

/** The stored return states in the page's words. */
const STATE_LABELS: Record<string, string> = {
  active: "активно",
  pending: "в ожидании",
  card_not_saved: "карта не сохранена",
  test_mode: "тестовый режим",
  failed: "не удалось",
  unreachable: "провайдер недоступен",
};

function notFound(): never {
  throw new Response("Платёж не найден", {
    status: 404,
    statusText: "Not Found",
  });
}

function viewOf(decision: CheckoutReturnDecision): CheckoutReturnView {
  if (decision.kind === "not_found") notFound();

  return decision.view;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const session = requireSession(context);
  const paymentId = new URL(request.url).searchParams.get("payment");

  if (!paymentId) notFound();

  // The identifier alone is not enough: the row must belong to the signed-in
  // user. Someone else's payment is not found, which reveals nothing.
  const row = await getPaymentForUser(paymentId, session.user.id);

  if (!row) notFound();

  const amountLabel = formatRub(row.amountMinor);
  const planName = getPlan(row.planId)?.name ?? null;

  // The provider has not been asked yet. A terminal row that somehow has no
  // provider identifier keeps the old waiting view rather than inventing a
  // result from a local failure.
  if (!row.providerPaymentId) {
    return viewOf(
      checkoutReturnView({
        payment: row,
        providerReachable: true,
        activation: null,
        amountLabel,
        planName,
      }),
    );
  }

  let providerPayment;

  try {
    providerPayment = await getPayment(row.providerPaymentId);
  } catch (error) {
    const reason = error instanceof GatewayError ? error.kind : "unknown";

    // Unreachable is a render, never a stored state: nothing is written here.
    return viewOf(
      checkoutReturnView({
        payment: row,
        providerReachable: false,
        providerErrorKind: reason,
        activation: null,
        amountLabel,
        planName,
      }),
    );
  }

  // Deliberate exception to "mutate in actions": the provider sends the browser
  // back here with a GET, so the re-fetched payment has to be applied while
  // rendering the result. The write is idempotent, and the provider — not the
  // browser — is the source of truth for what happened.
  const outcome = await applyProviderPayment(row.id, providerPayment);
  // A replaced checkout that was paid anyway gets an automatic refund. The
  // view must say so, not send the payer to support after we took the money.
  const refund = await getRefundForPayment(row.id);

  return viewOf(
    checkoutReturnView({
      payment: row,
      providerReachable: true,
      activation: outcome,
      providerCardLast4: providerPayment.paymentMethod?.card?.last4 ?? null,
      amountLabel,
      planName,
      refund: refund
        ? {
            status: refund.status,
            amountLabel: formatRub(refund.amountMinor),
          }
        : null,
    }),
  );
}

export default function BillingReturn({ loaderData }: Route.ComponentProps) {
  const { state, amountLabel, nextChargeAt, cardLast4, message } = loaderData;
  const stateLabel = STATE_LABELS[state] ?? state;

  const color =
    state === "active"
      ? "green"
      : state === "pending" || state === "unreachable"
        ? "blue"
        : "red";

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Результат оплаты"
          description={amountLabel + " · " + stateLabel}
        />

        <DataPanel
          title={state === "active" ? "Тариф активирован" : "Статус платежа"}
          actions={
            <Badge color={color} variant="light">
              {stateLabel}
            </Badge>
          }
        >
          <Stack gap="md">
            <Alert color={color} title="Что произошло">
              {message}
            </Alert>

            {state === "active" && nextChargeAt ? (
              <Text size="sm">
                Следующее списание: {formatRuDate(nextChargeAt)}
              </Text>
            ) : null}

            {state === "active" && cardLast4 ? (
              <Text size="sm">Карта, оканчивающаяся на {cardLast4}</Text>
            ) : null}

            <Group gap="md">
              <Anchor component={Link} to="/billing">
                Вернуться к оплате
              </Anchor>
              {state === "active" ? (
                <Anchor component={Link} to="/pro">
                  Открыть тариф
                </Anchor>
              ) : null}
            </Group>
          </Stack>
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
