import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, gt, isNotNull, lte } from "drizzle-orm";

import { appLink } from "../auth/urls";
import { mapWithConcurrency } from "../utils/concurrency";
import { formatRuDate } from "../utils/dates";
import { billingEvent, consent, subscription } from "../db/billing-schema";
import { db } from "../db/db.server";
import { user } from "../db/schema";
import { idempotencyKey } from "../email/idempotency.server";
import { sendTemplateEmail } from "../email/send-template.server";
import type { TemplateName, TemplateProps } from "../email/templates.server";
import { transitionLog } from "../state-machine";
import { billingLog } from "./billing-log.server";
import { billingConfig } from "./config.server";
import { describeDecline, type DunningFailureOutcome } from "./dunning.server";
import { formatRub, getPlan, monthWord } from "./plans.server";
import type { PaymentRow, SubscriptionRow } from "./subscription.server";

/**
 * The six billing notices, delivered through the same Nightmail pipeline as
 * the auth mail.
 *
 * Two rules shape this module. A notice must never be able to undo the
 * operation that triggered it, so every export resolves: an unconfigured
 * mailbox, a missing recipient and a delivery failure each log and return.
 * And a notice must be sent once per event, so each one first claims a row in
 * the existing `billing_event` table — unique on event type plus object id —
 * before it calls the provider. The marker is written before the send, like
 * the auth flow's idempotency key, so a retried webhook cannot send twice.
 *
 * `billing_event.processedAt` has two meanings. A webhook row writes it at
 * the END of the operation, when the provider object has been applied. A mail
 * row writes it at the START, as the claim timestamp, so a crashed send cannot
 * repeat. That makes a legacy mail row's `processedAt` a claim, never proof
 * that a message went out; the additive `state` column carries the phase
 * (`claimed`, `sent`, `failed`, and `skipped` for a send that never claimed a
 * row). A row stuck at `claimed` is a send that was attempted and may have
 * crashed, so it must never be re-sent.
 */

export type BillingMailEvent =
  | "mail.subscription-started"
  | "mail.charge-succeeded"
  | "mail.charge-failed"
  | "mail.upcoming-charge"
  | "mail.subscription-cancelled"
  | "mail.subscription-suspended";

/** A bounded batch keeps one slow mailbox from stalling the billing tick. */
export const UPCOMING_CHARGE_BATCH_SIZE = 25;

/** Four sends in flight: enough to overlap latency, few enough for the mailer. */
const UPCOMING_CHARGE_CONCURRENCY = 4;

export type MailEventPhase = "claimed" | "sent" | "skipped" | "failed";

/** What the send attempt did; `not_attempted` is the claim window itself. */
export type MailSendResult = "sent" | "failed" | "not_attempted";

/**
 * The phase of one notice delivery decision.
 *
 * An unconfigured mailbox, a missing recipient and a claim lost to an earlier
 * delivery all skip without writing anything. A won claim is `claimed` until
 * the provider answers, then `sent` or `failed`. Skips rank first so the
 * gates can never be bypassed by the send outcome.
 */
export function mailEventPhase(input: {
  configured: boolean;
  recipient: boolean;
  claimWon: boolean;
  sendResult: MailSendResult;
}): MailEventPhase {
  if (!input.configured) return "skipped";
  if (!input.recipient) return "skipped";
  if (!input.claimWon) return "skipped";
  if (input.sendResult === "sent") return "sent";
  if (input.sendResult === "failed") return "failed";

  return "claimed";
}

/** One lifecycle line per notice transition; names only, never a recipient. */
function logMailTransition(input: {
  from: MailEventPhase | "none";
  eventType: BillingMailEvent;
  to: MailEventPhase;
  outcome: "applied" | "rejected";
  reason?: string;
}): void {
  transitionLog({
    machine: "mail",
    from: input.from,
    event: input.eventType,
    to: input.to,
    outcome: input.outcome,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Deliberately narrow: both values come from the shared Nightmail setup. */
export function billingMailConfigured(): boolean {
  return Boolean(
    process.env.NIGHTMAIL_API_KEY?.trim() &&
    process.env.NIGHTMAIL_FROM_EMAIL?.trim(),
  );
}

function dateLabel(value: Date | null | undefined): string | null {
  return value ? formatRuDate(value) : null;
}

function planName(row: SubscriptionRow): string {
  return getPlan(row.planId)?.name ?? "Про";
}

function intervalLabel(row: SubscriptionRow): string {
  const months = row.intervalMonths || 1;

  return `${months} ${monthWord(months)}`;
}

async function recipient(
  userId: string,
): Promise<{ email: string; name?: string } | null> {
  const [row] = await db
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!row?.email) return null;

  return { email: row.email, name: row.name?.trim() || undefined };
}

/**
 * The consent version the payer actually accepted. A subscription created
 * outside a checkout has no consent row, so the configured version is shown
 * as the best available statement.
 */
async function acceptedConsentVersion(subscriptionId: string): Promise<string> {
  const [row] = await db
    .select({ documentVersion: consent.documentVersion })
    .from(consent)
    .where(
      and(
        eq(consent.subscriptionId, subscriptionId),
        eq(consent.kind, "autopayment"),
      ),
    )
    .orderBy(desc(consent.acceptedAt))
    .limit(1);

  return row?.documentVersion ?? billingConfig().termsVersion;
}

type Delivery<T extends TemplateName> = {
  eventType: BillingMailEvent;
  /** The unique half of the marker: one message per event. */
  objectId: string;
  template: T;
  props: TemplateProps<T>;
  to: string;
  keyPrefix: string;
  details?: Record<string, unknown>;
};

/**
 * Claim the event before sending. `billing_event` is unique on
 * (eventType, objectId), so the insert is the once-per-event lock: a duplicate
 * webhook, a reloaded return page or a repeated tick loses the insert and
 * skips the send.
 */
async function claimMailEvent(
  eventType: BillingMailEvent,
  objectId: string,
  now: Date,
): Promise<boolean> {
  const inserted = await db
    .insert(billingEvent)
    .values({
      id: randomUUID(),
      eventType,
      objectId,
      payload: JSON.stringify({ template: eventType }),
      receivedAt: now,
      processedAt: now,
      state: "claimed",
    })
    .onConflictDoNothing()
    .returning({ id: billingEvent.id });

  return inserted.length > 0;
}

/**
 * Record what the send attempt did. A failed update is itself a log line, not
 * an exception: the message may already have left, and the caller's state
 * change must not be undone by bookkeeping.
 */
async function markMailState(
  eventType: BillingMailEvent,
  objectId: string,
  state: "sent" | "failed",
  context: Record<string, unknown>,
): Promise<void> {
  try {
    await db
      .update(billingEvent)
      .set({ state })
      .where(
        and(
          eq(billingEvent.eventType, eventType),
          eq(billingEvent.objectId, objectId),
        ),
      );
  } catch (error) {
    billingLog("mail.failed", {
      ...context,
      reason: "state_not_recorded",
      kind: error instanceof Error ? error.name : "unknown",
    });
  }
}

async function deliver<T extends TemplateName>({
  eventType,
  objectId,
  template,
  props,
  to,
  keyPrefix,
  details = {},
}: Delivery<T>): Promise<boolean> {
  const context = { eventType, template, ...details };
  const configured = billingMailConfigured();

  /** The pure phase for this attempt, with the gate inputs it needs. */
  const phaseFor = (
    hasRecipient: boolean,
    claimWon: boolean,
    sendResult: MailSendResult,
  ) =>
    mailEventPhase({
      configured,
      recipient: hasRecipient,
      claimWon,
      sendResult,
    });

  /** A send that never claimed a row is a skip, in the pure policy's words. */
  const skip = (reason: string) =>
    logMailTransition({
      from: "none",
      eventType,
      to: phaseFor(Boolean(to), false, "not_attempted"),
      outcome: "rejected",
      reason,
    });

  if (!configured) {
    billingLog("mail.skipped", { ...context, reason: "unconfigured" });
    skip("unconfigured");

    return false;
  }

  if (!to) {
    billingLog("mail.skipped", { ...context, reason: "no_recipient" });
    skip("no_recipient");

    return false;
  }

  let claimed: boolean;

  try {
    claimed = await claimMailEvent(eventType, objectId, new Date());
  } catch (error) {
    // No claim was written, so nothing can have been sent.
    billingLog("mail.failed", {
      ...context,
      kind: error instanceof Error ? error.name : "unknown",
    });
    skip("claim_failed");

    return false;
  }

  if (!claimed) {
    billingLog("mail.skipped", { ...context, reason: "already_sent" });
    skip("already_sent");

    return false;
  }

  // The claim is on disk before the provider is called: a crash in the send
  // leaves the row `claimed`, which is a notice that must not be repeated.
  logMailTransition({
    from: "none",
    eventType,
    to: phaseFor(true, true, "not_attempted"),
    outcome: "applied",
  });

  try {
    await sendTemplateEmail({
      template,
      props,
      to,
      idempotencyKey: idempotencyKey(keyPrefix, objectId),
    });

    await markMailState(eventType, objectId, "sent", context);
    billingLog("mail.sent", context);
    logMailTransition({
      from: "claimed",
      eventType,
      to: "sent",
      outcome: "applied",
    });

    return true;
  } catch (error) {
    // The money and the state have already moved. A failed notice is a log
    // line, never a rollback and never an exception for the caller.
    await markMailState(eventType, objectId, "failed", context);
    billingLog("mail.failed", {
      ...context,
      kind: error instanceof Error ? error.name : "unknown",
    });
    logMailTransition({
      from: "claimed",
      eventType,
      to: "failed",
      outcome: "applied",
    });

    return false;
  }
}

/**
 * The one place a notice's own bookkeeping can fail (a database read before
 * `deliver`). It resolves false instead of surfacing that failure upward, so a
 * failed notice can never roll back the payment or subscription change that
 * triggered it.
 */
async function neverThrowNotice(
  eventType: BillingMailEvent,
  details: Record<string, unknown>,
  work: () => Promise<boolean>,
): Promise<boolean> {
  try {
    return await work();
  } catch (error) {
    billingLog("mail.failed", {
      eventType,
      ...details,
      kind: error instanceof Error ? error.name : "unknown",
    });

    return false;
  }
}

/**
 * Subscription started: every fact the payer agreed to in one place — the
 * frozen price, the interval, the paid period, the next charge date, the
 * route to cancel and the consent version.
 *
 * Keyed on subscription + payment: the subscription row survives a later
 * re-checkout, while the payment identifies this activation.
 */
export function sendSubscriptionStartedEmail(
  subscriptionRow: SubscriptionRow,
  paymentRow: PaymentRow,
): Promise<boolean> {
  return neverThrowNotice(
    "mail.subscription-started",
    { subscriptionId: subscriptionRow.id, paymentId: paymentRow.id },
    async () => {
      const to = await recipient(subscriptionRow.userId);

      if (!to) {
        billingLog("mail.skipped", {
          eventType: "mail.subscription-started",
          subscriptionId: subscriptionRow.id,
          reason: "no_recipient",
        });

        return false;
      }

      return deliver({
        eventType: "mail.subscription-started",
        objectId: subscriptionRow.id + ":" + paymentRow.id,
        template: "subscription-started",
        to: to.email,
        keyPrefix: "billing-started",
        details: {
          subscriptionId: subscriptionRow.id,
          paymentId: paymentRow.id,
        },
        props: {
          name: to.name,
          planName: planName(subscriptionRow),
          priceLabel: formatRub(subscriptionRow.amountMinor),
          intervalLabel: intervalLabel(subscriptionRow),
          periodStart:
            dateLabel(subscriptionRow.currentPeriodStart) ?? "сегодня",
          periodEnd:
            dateLabel(subscriptionRow.currentPeriodEnd) ?? "следующий период",
          nextChargeDate:
            dateLabel(subscriptionRow.currentPeriodEnd) ?? "не запланировано",
          cancellationUrl: appLink("/billing"),
          consentVersion: await acceptedConsentVersion(subscriptionRow.id),
        },
      });
    },
  );
}

/**
 * A successful charge, initial or renewal. The payment is the event, so a
 * return-page reload, a duplicate webhook and the sweep produce one message.
 */
export function sendChargeSucceededEmail(
  subscriptionRow: SubscriptionRow,
  paymentRow: PaymentRow,
): Promise<boolean> {
  return neverThrowNotice(
    "mail.charge-succeeded",
    { subscriptionId: subscriptionRow.id, paymentId: paymentRow.id },
    async () => {
      if (paymentRow.isTest && !billingConfig().allowTestPayments) {
        billingLog("mail.skipped", {
          eventType: "mail.charge-succeeded",
          paymentId: paymentRow.id,
          reason: "test_payment",
        });

        return false;
      }

      const to = await recipient(subscriptionRow.userId);

      if (!to) {
        billingLog("mail.skipped", {
          eventType: "mail.charge-succeeded",
          paymentId: paymentRow.id,
          reason: "no_recipient",
        });

        return false;
      }

      return deliver({
        eventType: "mail.charge-succeeded",
        objectId: paymentRow.id,
        template: "charge-succeeded",
        to: to.email,
        keyPrefix: "billing-charge",
        details: {
          subscriptionId: subscriptionRow.id,
          paymentId: paymentRow.id,
        },
        props: {
          name: to.name,
          planName: planName(subscriptionRow),
          amountLabel: formatRub(paymentRow.amountMinor),
          chargedOn: dateLabel(paymentRow.settledAt) ?? dateLabel(new Date())!,
          periodStart:
            dateLabel(subscriptionRow.currentPeriodStart) ?? "сегодня",
          periodEnd:
            dateLabel(subscriptionRow.currentPeriodEnd) ?? "следующий период",
          nextChargeDate: subscriptionRow.cancelAtPeriodEnd
            ? null
            : dateLabel(subscriptionRow.currentPeriodEnd),
          cardLast4: subscriptionRow.cardLast4,
          billingUrl: appLink("/billing"),
        },
      });
    },
  );
}

/**
 * A declined renewal, with the dunning outcome that followed it. A retryable
 * decline states the next attempt; a permanent one states the action needed.
 * The event is the attempt, so a later retry sends its own message.
 */
export function sendChargeFailedEmail(
  subscriptionRow: SubscriptionRow,
  paymentRow: PaymentRow,
  outcome: DunningFailureOutcome,
): Promise<boolean> {
  const objectId = paymentRow.id + ":" + paymentRow.attempt;

  return neverThrowNotice(
    "mail.charge-failed",
    {
      subscriptionId: subscriptionRow.id,
      paymentId: paymentRow.id,
      attempt: paymentRow.attempt,
    },
    async () => {
      const to = await recipient(subscriptionRow.userId);

      if (!to) {
        billingLog("mail.skipped", {
          eventType: "mail.charge-failed",
          paymentId: paymentRow.id,
          reason: "no_recipient",
        });

        return false;
      }

      const reason =
        describeDecline(
          paymentRow.failureReason ?? subscriptionRow.lastFailureReason,
        ) ?? "Платёж отклонён.";

      return deliver({
        eventType: "mail.charge-failed",
        objectId,
        template: "charge-failed",
        to: to.email,
        keyPrefix: "billing-charge-failed",
        details: {
          subscriptionId: subscriptionRow.id,
          paymentId: paymentRow.id,
          attempt: paymentRow.attempt,
          status: outcome.status,
        },
        props: {
          name: to.name,
          planName: planName(subscriptionRow),
          amountLabel: formatRub(paymentRow.amountMinor),
          reason,
          nextAttemptDate:
            outcome.status === "past_due"
              ? dateLabel(outcome.nextRetryAt)
              : null,
          actionRequired: outcome.status !== "past_due",
          billingUrl: appLink("/billing"),
        },
      });
    },
  );
}

/**
 * The notice before a renewal. It runs ahead of the renewal pass and only
 * selects periods that have not ended yet, so a payer is warned before the
 * charge rather than after it. One message per subscription and period.
 */
export type UpcomingChargeNoticesResult = {
  considered: number;
  sent: number;
  skipped: number;
};

export async function sendUpcomingChargeNotices(
  now: Date = new Date(),
): Promise<UpcomingChargeNoticesResult> {
  const result: UpcomingChargeNoticesResult = {
    considered: 0,
    sent: 0,
    skipped: 0,
  };

  if (!billingMailConfigured()) {
    billingLog("mail.skipped", {
      eventType: "mail.upcoming-charge",
      reason: "unconfigured",
    });

    return result;
  }

  try {
    const config = billingConfig();
    const horizon = new Date(
      now.getTime() + config.preChargeNoticeDays * DAY_MS,
    );

    const rows = await db
      .select()
      .from(subscription)
      .where(
        and(
          eq(subscription.status, "active"),
          eq(subscription.cancelAtPeriodEnd, false),
          ...(config.allowTestPayments ? [] : [eq(subscription.isTest, false)]),
          isNotNull(subscription.paymentMethodId),
          isNotNull(subscription.currentPeriodEnd),
          gt(subscription.currentPeriodEnd, now),
          lte(subscription.currentPeriodEnd, horizon),
        ),
      )
      .orderBy(asc(subscription.currentPeriodEnd))
      .limit(UPCOMING_CHARGE_BATCH_SIZE);

    result.considered = rows.length;

    // Each row is an independent message with its own marker, so the batch can
    // overlap; the limit keeps the mailer inside its rate budget.
    await mapWithConcurrency(rows, UPCOMING_CHARGE_CONCURRENCY, async (row) => {
      const to = await recipient(row.userId);
      const sent = to
        ? await deliver({
            eventType: "mail.upcoming-charge",
            objectId: row.id + ":" + row.periodIndex,
            template: "upcoming-charge",
            to: to.email,
            keyPrefix: "billing-upcoming",
            details: {
              subscriptionId: row.id,
              periodIndex: row.periodIndex,
            },
            props: {
              name: to.name,
              planName: planName(row),
              amountLabel: formatRub(row.amountMinor),
              chargeDate:
                dateLabel(row.currentPeriodEnd) ?? "конец текущего периода",
              cardLast4: row.cardLast4,
              manageUrl: appLink("/billing"),
            },
          })
        : false;

      if (sent) result.sent += 1;
      else result.skipped += 1;
    });
  } catch (error) {
    billingLog("mail.failed", {
      eventType: "mail.upcoming-charge",
      kind: error instanceof Error ? error.name : "unknown",
    });
  }

  return result;
}

/**
 * Cancellation, with the date access actually ends: the period end for a
 * cancel-at-period-end, the moment it happened for an immediate cancellation.
 * Repeating the action reuses the stored cancellation timestamp, so the
 * marker makes the second send a no-op.
 */
export function sendSubscriptionCancelledEmail(
  subscriptionRow: SubscriptionRow,
  endsAt: Date,
): Promise<boolean> {
  return neverThrowNotice(
    "mail.subscription-cancelled",
    { subscriptionId: subscriptionRow.id },
    async () => {
      const to = await recipient(subscriptionRow.userId);

      if (!to) {
        billingLog("mail.skipped", {
          eventType: "mail.subscription-cancelled",
          subscriptionId: subscriptionRow.id,
          reason: "no_recipient",
        });

        return false;
      }

      return deliver({
        eventType: "mail.subscription-cancelled",
        // The cancellation timestamp keeps a repeat cancel-at-period-end (which
        // reuses it) deduplicated, while a cancel, resume and cancel again is a
        // new event and gets its own notice.
        objectId:
          subscriptionRow.id +
          ":" +
          (subscriptionRow.canceledAt ?? endsAt).toISOString(),
        template: "subscription-cancelled",
        to: to.email,
        keyPrefix: "billing-cancelled",
        details: { subscriptionId: subscriptionRow.id },
        props: {
          name: to.name,
          planName: planName(subscriptionRow),
          endsAt: dateLabel(endsAt) ?? "конец текущего периода",
          manageUrl: appLink("/billing"),
        },
      });
    },
  );
}

/**
 * Suspension: attempts are over and access has ended. The message says what
 * stopped and how to start again — a new checkout and a new consent — rather
 * than implying that waiting will restore it.
 */
export function sendSubscriptionSuspendedEmail(
  subscriptionRow: SubscriptionRow,
  suspendedAt: Date,
): Promise<boolean> {
  return neverThrowNotice(
    "mail.subscription-suspended",
    { subscriptionId: subscriptionRow.id },
    async () => {
      const to = await recipient(subscriptionRow.userId);

      if (!to) {
        billingLog("mail.skipped", {
          eventType: "mail.subscription-suspended",
          subscriptionId: subscriptionRow.id,
          reason: "no_recipient",
        });

        return false;
      }

      return deliver({
        eventType: "mail.subscription-suspended",
        objectId: subscriptionRow.id + ":" + suspendedAt.toISOString(),
        template: "subscription-suspended",
        to: to.email,
        keyPrefix: "billing-suspended",
        details: { subscriptionId: subscriptionRow.id },
        props: {
          name: to.name,
          planName: planName(subscriptionRow),
          reason:
            describeDecline(subscriptionRow.lastFailureReason) ??
            "Автоматическое продление не удалось.",
          endedAt:
            dateLabel(subscriptionRow.currentPeriodEnd) ??
            dateLabel(suspendedAt) ??
            "сегодня",
          restartUrl: appLink("/billing"),
        },
      });
    },
  );
}
