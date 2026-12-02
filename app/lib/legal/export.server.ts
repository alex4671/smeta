import { asc, desc, eq, inArray } from "drizzle-orm";

import { consent, payment, refund, subscription } from "../db/billing-schema";
import { db } from "../db/db.server";
import {
  contractorProfile,
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { user } from "../db/schema";

export type AccountExport = Awaited<ReturnType<typeof buildAccountExport>>;

/**
 * Everything a person authored or that identifies them, in one JSON document.
 * It deliberately omits the provider's saved-method token: the token is a
 * credential we hold, not data the person gave us. Payment amounts and card
 * labels stay, because they are the payer's own history.
 */
export async function buildAccountExport(userId: string) {
  const [account] = await db
    .select()
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!account) throw new Error("Cannot export a missing account.");

  const [profile] = await db
    .select()
    .from(contractorProfile)
    .where(eq(contractorProfile.userId, userId))
    .limit(1);

  const estimates = await db
    .select()
    .from(estimate)
    .where(eq(estimate.userId, userId))
    .orderBy(desc(estimate.createdAt), asc(estimate.id));

  const estimateIds = estimates.map((row) => row.id);
  const sections =
    estimateIds.length > 0
      ? await db
          .select()
          .from(estimateSection)
          .where(inArray(estimateSection.estimateId, estimateIds))
          .orderBy(asc(estimateSection.position), asc(estimateSection.id))
      : [];
  const sectionIds = sections.map((row) => row.id);
  const items =
    sectionIds.length > 0
      ? await db
          .select()
          .from(estimateItem)
          .where(inArray(estimateItem.sectionId, sectionIds))
          .orderBy(asc(estimateItem.position), asc(estimateItem.id))
      : [];

  const [subscriptionRow] = await db
    .select()
    .from(subscription)
    .where(eq(subscription.userId, userId))
    .limit(1);

  const payments = await db
    .select()
    .from(payment)
    .where(eq(payment.userId, userId))
    .orderBy(desc(payment.createdAt), asc(payment.id));
  const refunds = await db
    .select()
    .from(refund)
    .where(eq(refund.userId, userId))
    .orderBy(desc(refund.createdAt), asc(refund.id));
  const consents = await db
    .select()
    .from(consent)
    .where(eq(consent.userId, userId))
    .orderBy(desc(consent.acceptedAt), asc(consent.id));

  return {
    format: "smeta-account-export",
    formatVersion: 1,
    exportedAt: new Date(),
    account: {
      id: account.id,
      name: account.name,
      email: account.email,
      emailVerified: account.emailVerified,
      image: account.image,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    },
    profile: profile
      ? {
          displayName: profile.displayName,
          phone: profile.phone,
          email: profile.email,
          address: profile.address,
          logoDataUrl: profile.logoDataUrl,
          createdAt: profile.createdAt,
          updatedAt: profile.updatedAt,
        }
      : null,
    estimates: estimates.map((row) => ({
      id: row.id,
      title: row.title,
      number: row.number,
      documentDate: row.documentDate,
      validUntil: row.validUntil,
      clientName: row.clientName,
      clientPhone: row.clientPhone,
      objectName: row.objectName,
      address: row.address,
      note: row.note,
      adjustmentKind: row.adjustmentKind,
      adjustmentBasisPoints: row.adjustmentBasisPoints,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      sections: sections
        .filter((section) => section.estimateId === row.id)
        .map((section) => ({
          id: section.id,
          title: section.title,
          position: section.position,
          items: items
            .filter((item) => item.sectionId === section.id)
            .map((item) => ({
              id: item.id,
              name: item.name,
              unit: item.unit,
              quantityMilli: item.quantityMilli,
              unitPriceMinor: item.unitPriceMinor,
              position: item.position,
            })),
        })),
    })),
    billing: {
      subscription: subscriptionRow
        ? {
            planId: subscriptionRow.planId,
            status: subscriptionRow.status,
            amountMinor: subscriptionRow.amountMinor,
            currency: subscriptionRow.currency,
            interval: subscriptionRow.interval,
            intervalMonths: subscriptionRow.intervalMonths,
            currentPeriodStart: subscriptionRow.currentPeriodStart,
            currentPeriodEnd: subscriptionRow.currentPeriodEnd,
            periodIndex: subscriptionRow.periodIndex,
            cancelAtPeriodEnd: subscriptionRow.cancelAtPeriodEnd,
            cardLast4: subscriptionRow.cardLast4,
            cardBrand: subscriptionRow.cardBrand,
            cardExpiryMonth: subscriptionRow.cardExpiryMonth,
            cardExpiryYear: subscriptionRow.cardExpiryYear,
            canceledAt: subscriptionRow.canceledAt,
            createdAt: subscriptionRow.createdAt,
          }
        : null,
      payments: payments.map((row) => ({
        id: row.id,
        kind: row.kind,
        periodIndex: row.periodIndex,
        attempt: row.attempt,
        status: row.status,
        amountMinor: row.amountMinor,
        currency: row.currency,
        isTest: row.isTest,
        createdAt: row.createdAt,
        settledAt: row.settledAt,
      })),
      refunds: refunds.map((row) => ({
        id: row.id,
        paymentId: row.paymentId,
        status: row.status,
        amountMinor: row.amountMinor,
        currency: row.currency,
        reason: row.reason,
        createdAt: row.createdAt,
        completedAt: row.completedAt,
      })),
      consents: consents.map((row) => ({
        id: row.id,
        kind: row.kind,
        documentVersion: row.documentVersion,
        wordingHash: row.wordingHash,
        amountMinor: row.amountMinor,
        currency: row.currency,
        period: row.period,
        acceptedAt: row.acceptedAt,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        revokedAt: row.revokedAt,
        revocationChannel: row.revocationChannel,
      })),
    },
  };
}
