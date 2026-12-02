import { formatRuDate } from "../utils/dates";
import type {
  BillingCardView,
  BillingPageState,
  BillingRefundSummary,
} from "./subscription.server";

/**
 * The Billing view: what the billing and account pages render, derived once
 * from the page state so the page never composes alerts and controls itself.
 *
 * | view | phase | owned data |
 * | --- | --- | --- |
 * | free | no row | — |
 * | incomplete | prepared checkout, no payment | card |
 * | active | active | next charge, card |
 * | active_cancelling | active + cancellation | access end, card |
 * | past_due | any past-due phase | decline, attempts, next retry, access end, card, whether it is cancelling |
 * | suspended | dunning window over, or stored suspended | decline, card |
 * | rebind_required | permanent decline | decline, card |
 * | canceled | canceled, or a period that ended while cancelling | card, refund history |
 * | test_only | a test row while the test switch is off | card |
 *
 * A view is a render decision, not a stored transition: it writes nothing and
 * logs nothing. Two invariants hold by construction:
 *
 * - only one alert-bearing case can match, because the result is one case;
 * - a view that grants access (active, active_cancelling, past_due) is
 *   returned only while Entitlement grants it too.
 *
 * The one case the ticket's union cannot express is `incomplete`: a checkout
 * was prepared and paid for, so the row exists and is neither free nor
 * canceled. It is modelled explicitly rather than relabelled, and keeps the
 * page's existing badge and checkout offer.
 *
 * A subscription whose phase looks live but whose Entitlement has run out
 * (an active row whose renewal never arrived and whose grace has passed, or a
 * stored period that is missing) renders as `canceled`: access is over, no
 * retry is scheduled and the page says so and offers a new checkout. It is
 * not `suspended`, because nothing is being retried and no dunning window
 * exists.
 */

export const BILLING_VIEW_KINDS = [
  "free",
  "incomplete",
  "active",
  "active_cancelling",
  "past_due",
  "suspended",
  "rebind_required",
  "canceled",
  "test_only",
] as const;

export type BillingViewKind = (typeof BILLING_VIEW_KINDS)[number];

export type BillingViewBadge = {
  color: "green" | "yellow";
  label: string;
};

export type BillingView =
  | { kind: "free" }
  | {
      kind: "incomplete";
      badge: BillingViewBadge;
      card: BillingCardView | null;
    }
  | {
      kind: "active";
      badge: BillingViewBadge;
      nextChargeAt: string | null;
      card: BillingCardView | null;
    }
  | {
      kind: "active_cancelling";
      badge: BillingViewBadge;
      accessEndsAt: string | null;
      card: BillingCardView | null;
    }
  | {
      kind: "past_due";
      badge: BillingViewBadge;
      failureMessage: string | null;
      attemptCount: number;
      maxAttempts: number;
      nextRetryAt: string | null;
      accessEndsAt: string | null;
      card: BillingCardView | null;
      /** A past-due row that is also cancelled at the period end. */
      cancelling: boolean;
    }
  | {
      kind: "suspended";
      badge: BillingViewBadge;
      failureMessage: string | null;
      card: BillingCardView | null;
    }
  | {
      kind: "rebind_required";
      badge: BillingViewBadge;
      failureMessage: string | null;
      card: BillingCardView | null;
    }
  | {
      kind: "canceled";
      badge: BillingViewBadge;
      card: BillingCardView | null;
      /** The refund history a cancellation leaves behind. */
      refunds: BillingRefundSummary[];
      /** A stored cancellation record, including one settlement closed. */
      cancelling: boolean;
      accessEndsAt: string | null;
    }
  | {
      kind: "test_only";
      badge: BillingViewBadge;
      card: BillingCardView | null;
    };

/**
 * The controls a view may offer. Derived from the Subscription phase, so a
 * button can never be rendered for a phase whose transition would reject it.
 */
export type BillingViewActions = {
  canCheckout: boolean;
  canCancelAtPeriodEnd: boolean;
  canCancelNow: boolean;
  canRemoveCard: boolean;
  canResume: boolean;
  showFreeCard: boolean;
};

export type BillingViewResult = {
  view: BillingView;
  actions: BillingViewActions;
};

export type BillingViewContext = {
  /** The live demo switch; it decides whether a test row is a real purchase. */
  allowTestPayments: boolean;
};

/** The phases whose Subscription can still be charged again. */
function isPaidPhase(phase: BillingPageState["phase"]): boolean {
  switch (phase) {
    case "active":
    case "active_cancelling":
    case "past_due":
    case "past_due_cancelling":
    case "past_due_no_payment_method":
      return true;
    case "free":
    case "incomplete":
    case "suspended":
    case "rebind_required":
    case "canceled":
      return false;
  }
}

/** The three phases the past-due view owns, named one by one. */
function isPastDue(phase: BillingPageState["phase"]): boolean {
  return (
    phase === "past_due" ||
    phase === "past_due_cancelling" ||
    phase === "past_due_no_payment_method"
  );
}

/** Stored phases in the badge's words. */
const BADGE_LABELS: Record<BillingPageState["status"], string> = {
  free: "Бесплатная",
  incomplete: "Ожидает оплаты",
  active: "Активна",
  past_due: "Просрочена",
  suspended: "Приостановлена",
  rebind_required: "Нужна новая карта",
  canceled: "Отменена",
};

function badgeFor(state: BillingPageState, granted: boolean): BillingViewBadge {
  return granted
    ? { color: "green", label: "Активна" }
    : { color: "yellow", label: BADGE_LABELS[state.status] ?? state.status };
}

/**
 * The denied cases. A live-looking phase whose Entitlement has run out is the
 * only phase that has no same-named denied view, so it renders as canceled:
 * access is over, nothing is retried and a new checkout is the way out.
 */
function deniedKind(
  phase: BillingPageState["phase"],
): "incomplete" | "suspended" | "rebind_required" | "canceled" {
  switch (phase) {
    case "incomplete":
      return "incomplete";
    case "suspended":
      return "suspended";
    case "rebind_required":
      return "rebind_required";
    case "canceled":
      return "canceled";
    default:
      return "canceled";
  }
}

function deniedView(state: BillingPageState): BillingView {
  const badge = badgeFor(state, false);

  switch (deniedKind(state.phase)) {
    case "incomplete":
      return { kind: "incomplete", badge, card: state.card };
    case "suspended":
      return {
        kind: "suspended",
        badge,
        failureMessage: state.failureMessage,
        card: state.card,
      };
    case "rebind_required":
      return {
        kind: "rebind_required",
        badge,
        failureMessage: state.failureMessage,
        card: state.card,
      };
    case "canceled":
      return {
        kind: "canceled",
        badge,
        card: state.card,
        refunds: state.refunds,
        // Settlement keeps the stored cancellation flag, so the page can still
        // say the subscription will not renew and when its access ended.
        cancelling: state.cancelAtPeriodEnd,
        accessEndsAt: state.cancelAtPeriodEnd ? state.currentPeriodEnd : null,
      };
  }
}

/**
 * Derive the one view and its control set. Test-only takes precedence over
 * every phase: a test row that grants no access is never rendered as a live
 * subscription, whatever its stored status says.
 */
export function billingView(
  state: BillingPageState,
  { allowTestPayments }: BillingViewContext,
): BillingViewResult {
  const view = deriveView(state, allowTestPayments);

  return { view, actions: actionsFor(state, view) };
}

function deriveView(
  state: BillingPageState,
  allowTestPayments: boolean,
): BillingView {
  if (state.phase === "free") return { kind: "free" };

  if (state.isTest && !allowTestPayments) {
    return {
      kind: "test_only",
      badge: badgeFor(state, false),
      card: state.card,
    };
  }

  // Entitlement and the phase are two facts; a view that grants access needs
  // both. A phase that merely looks live does not grant access on its own.
  const granted = state.hasProAccess && isPaidPhase(state.phase);
  const badge = badgeFor(state, granted);

  if (granted) {
    if (state.phase === "active") {
      return {
        kind: "active",
        badge,
        nextChargeAt: state.nextChargeAt,
        card: state.card,
      };
    }

    if (state.phase === "active_cancelling") {
      return {
        kind: "active_cancelling",
        badge,
        accessEndsAt: state.accessEndsAt,
        card: state.card,
      };
    }

    return {
      kind: "past_due",
      badge,
      failureMessage: state.failureMessage,
      attemptCount: state.attemptCount,
      maxAttempts: state.maxAttempts,
      nextRetryAt: state.nextRetryAt,
      accessEndsAt: state.accessEndsAt,
      card: state.card,
      cancelling: state.cancelAtPeriodEnd,
    };
  }

  return deniedView(state);
}

/**
 * The control table. Checkout is offered to anyone without access and to a
 * past-due subscriber, whose recovery path is a working card. Every mutation
 * needs a live paid phase; a test-only view offers none of them, because the
 * row grants nothing to cancel, remove or resume.
 */
function actionsFor(
  state: BillingPageState,
  view: BillingView,
): BillingViewActions {
  const paid = isPaidPhase(state.phase);
  const pastDue = isPastDue(state.phase);
  const card = state.card !== null;

  const none: BillingViewActions = {
    canCheckout: !state.hasProAccess || pastDue,
    canCancelAtPeriodEnd: false,
    canCancelNow: false,
    canRemoveCard: false,
    canResume: false,
    showFreeCard: false,
  };

  if (view.kind === "free") return { ...none, showFreeCard: true };
  if (view.kind === "test_only") return none;

  return {
    ...none,
    canCancelAtPeriodEnd: paid && !state.cancelAtPeriodEnd,
    canCancelNow: paid,
    canRemoveCard: paid && card,
    canResume: paid && state.cancelAtPeriodEnd && card,
  };
}

/**
 * The cancellation notice both billing pages render. The cancelling views own
 * it - `active_cancelling` always, `past_due` and `canceled` only while the
 * row still records a cancellation - and each carries the access end the
 * notice prints. Derived once here, so the two pages cannot drift apart.
 */
export type BillingCancellationNotice = {
  cancelling: boolean;
  /** The access end as the notice prints it, or null when there is none. */
  accessEnd: string | null;
};

function noticeDate(value: string): string {
  return formatRuDate(value);
}

export function cancellationNotice(
  view: BillingView,
): BillingCancellationNotice {
  switch (view.kind) {
    case "active_cancelling":
      return {
        cancelling: true,
        accessEnd: view.accessEndsAt ? noticeDate(view.accessEndsAt) : null,
      };
    case "past_due":
    case "canceled":
      return {
        cancelling: view.cancelling,
        accessEnd: view.accessEndsAt ? noticeDate(view.accessEndsAt) : null,
      };
    case "free":
    case "incomplete":
    case "active":
    case "suspended":
    case "rebind_required":
    case "test_only":
      return { cancelling: false, accessEnd: null };
  }
}

/** Whether a view renders as a subscription Entitlement grants access to. */
export function billingViewGrantsAccess(view: BillingView): boolean {
  return (
    view.kind === "active" ||
    view.kind === "active_cancelling" ||
    view.kind === "past_due"
  );
}
