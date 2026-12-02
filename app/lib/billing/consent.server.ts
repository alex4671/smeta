import { createHash, randomUUID } from "node:crypto";

import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "../db/db.server";
import { consent, subscription, type ConsentKind } from "../db/billing-schema";
import {
  AUTOPAYMENT_CONSENT_TEXT,
  PERSONAL_DATA_CONSENT_TEXT,
} from "../legal/consent-text";
import { transitionLog } from "../state-machine";
import { billingConfig } from "./config.server";
import { consentPhase } from "./money-state.server";

/**
 * Consent is evidence, not a setting. Each record is appended once and only
 * its revocation is added later. The autopayment consent and the personal-data
 * consent are separate kinds even though the page shows one checkbox: the
 * checkbox label covers both, the table keeps two rows.
 */

export type { ConsentKind };

export type ConsentWording = {
  kind: ConsentKind;
  /** Short label for the form and for support. */
  title: string;
  /** The exact wording shown to the payer; its hash is stored. */
  text: string;
};

export const CONSENT_WORDINGS: Record<ConsentKind, ConsentWording> = {
  autopayment: {
    kind: "autopayment",
    title: "Автоматические регулярные платежи",
    text: AUTOPAYMENT_CONSENT_TEXT,
  },
  "personal-data": {
    kind: "personal-data",
    title: "Обработка персональных данных",
    text: PERSONAL_DATA_CONSENT_TEXT,
  },
};

/**
 * The autopayment wording on its own. Resuming a cancelled subscription
 * authorises recurring charges again, but nothing touches the personal-data
 * consent, so the resume form shows exactly the text its record hashes.
 */
export function autopaymentConsentLabel(): string {
  return CONSENT_WORDINGS.autopayment.text;
}

/** The privacy consent shown on signup, before a subscription exists. */
export function personalDataConsentLabel(): string {
  return CONSENT_WORDINGS["personal-data"].text;
}

/** One checkbox label covering both consents, in the order they are recorded. */
export function consentLabel(): string {
  return (
    CONSENT_WORDINGS.autopayment.text +
    " " +
    CONSENT_WORDINGS["personal-data"].text
  );
}

export function consentWordingHash(kind: ConsentKind): string {
  return createHash("sha256").update(CONSENT_WORDINGS[kind].text).digest("hex");
}

export type ConsentRow = typeof consent.$inferSelect;

export type RecordConsentInput = {
  userId: string;
  /** Null for a signup consent: it is accepted before a subscription exists. */
  subscriptionId: string | null;
  kind: ConsentKind;
  amountMinor: number | null;
  currency: string | null;
  /** The billing period the payer agreed to, e.g. "1 month". */
  period: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  acceptedAt?: Date;
};

function documentVersion(): string {
  return billingConfig().termsVersion;
}

/**
 * The version the page is about to show. It is the same value `recordConsent`
 * writes, so a checkbox cannot display one revision and store another.
 */
export function consentDocumentVersion(): string {
  return documentVersion();
}

/**
 * Append one consent row. The wording hash identifies exactly what was shown;
 * the amount, currency and period record what the payer agreed to.
 */
export async function recordConsent(
  input: RecordConsentInput,
): Promise<ConsentRow> {
  const row: ConsentRow = {
    id: randomUUID(),
    userId: input.userId,
    subscriptionId: input.subscriptionId,
    kind: input.kind,
    documentVersion: documentVersion(),
    wordingHash: consentWordingHash(input.kind),
    amountMinor: input.amountMinor,
    currency: input.currency,
    period: input.period,
    acceptedAt: input.acceptedAt ?? new Date(),
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
    revokedAt: null,
    revocationChannel: null,
  };

  await db.insert(consent).values(row);

  transitionLog({
    machine: "consent",
    from: "none",
    event: "recorded:" + input.kind,
    to: consentPhase(row).phase,
    outcome: "applied",
  });

  return row;
}

/**
 * The autopayment Consent the subscription actually relies on: the latest
 * accepted record that has not been revoked. The append-only history keeps the
 * earlier revoked rows; this selector is the only way to ask which one is
 * current. It is scoped to the subscription when one is given, so a record
 * from another subscription can never be mistaken for this one.
 */
export async function currentAutopaymentConsent(
  userId: string,
  subscriptionId?: string,
): Promise<ConsentRow | null> {
  const [row] = await db
    .select()
    .from(consent)
    .where(
      and(
        eq(consent.userId, userId),
        eq(consent.kind, "autopayment"),
        isNull(consent.revokedAt),
        ...(subscriptionId ? [eq(consent.subscriptionId, subscriptionId)] : []),
      ),
    )
    .orderBy(desc(consent.acceptedAt))
    .limit(1);

  return row ?? null;
}

/**
 * Record both kinds for one checkout. They are two rows by design, not one
 * row with a flag, so a later revocation of the autopayment consent leaves the
 * personal-data record intact.
 */
export async function recordCheckoutConsents(
  input: Omit<RecordConsentInput, "kind">,
): Promise<ConsentRow[]> {
  // Two independent rows, one per consent kind, so both inserts start
  // together; the array still comes back in the documented order.
  const [autopayment, personalData] = await Promise.all([
    recordConsent({
      ...input,
      kind: "autopayment",
    }),
    recordConsent({
      ...input,
      kind: "personal-data",
    }),
  ]);

  return [autopayment, personalData];
}

/**
 * Revoke the autopayment consent without touching the personal-data one.
 * Cancellation, card removal, dunning and account deletion call this with
 * their own channel; the helper is idempotent and returns how many open
 * records it closed.
 *
 * Revoking the current consent also clears the Subscription's audit pointer,
 * so it can never refer to a revoked record. The consent rows themselves stay
 * append-only: only their revocation time and channel are added, and the
 * cleared column on the Subscription is a pointer, not evidence. A resumed
 * subscription writes its fresh consent pointer through resumeSubscription.
 */
export async function revokeAutopaymentConsent(
  userId: string,
  channel: string,
  at: Date = new Date(),
): Promise<number> {
  const result = await db
    .update(consent)
    .set({ revokedAt: at, revocationChannel: channel })
    .where(
      and(
        eq(consent.userId, userId),
        eq(consent.kind, "autopayment"),
        isNull(consent.revokedAt),
      ),
    )
    .run();

  // consentId only ever points at an autopayment row, and revoking closes every
  // open one for this user (one Subscription per user). Clearing it here is
  // idempotent and race-safe, and keeps the pointer honest on a repeated
  // revocation as well.
  await db
    .update(subscription)
    .set({ consentId: null })
    .where(
      and(eq(subscription.userId, userId), isNotNull(subscription.consentId)),
    )
    .run();

  transitionLog({
    machine: "consent",
    from: "open",
    event: "autopayment_revoked",
    to: result.changes > 0 ? "revoked" : "open",
    outcome: result.changes > 0 ? "applied" : "rejected",
    ...(result.changes > 0 ? {} : { reason: "no_open_consent" }),
  });

  return result.changes;
}
