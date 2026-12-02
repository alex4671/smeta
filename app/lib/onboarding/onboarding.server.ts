import { and, count, eq, isNotNull } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
  shareLink,
} from "../db/estimates-schema";
import { onboardingProgress } from "../db/onboarding-schema";
import {
  ONBOARDING_STEPS,
  type OnboardingStatus,
  type OnboardingStepId,
} from "./onboarding";

/**
 * Most checklist steps are evidence, not a flag: an estimate row, a line
 * inserted from the price list, a share link. Only the PDF download has no
 * domain row of its own, so it lives in onboarding_progress. A reload, a new
 * session or another device therefore sees the same progress.
 */
export async function getOnboardingStatus(
  userId: string,
): Promise<OnboardingStatus> {
  const [estimateCount, priceLine, share, progress] = await Promise.all([
    db
      .select({ total: count() })
      .from(estimate)
      .where(eq(estimate.userId, userId)),
    db
      .select({ id: estimateItem.id })
      .from(estimateItem)
      .innerJoin(
        estimateSection,
        eq(estimateItem.sectionId, estimateSection.id),
      )
      .innerJoin(estimate, eq(estimateSection.estimateId, estimate.id))
      .where(
        and(eq(estimate.userId, userId), isNotNull(estimateItem.priceItemId)),
      )
      .limit(1),
    db
      .select({ id: shareLink.id })
      .from(shareLink)
      .innerJoin(estimate, eq(shareLink.estimateId, estimate.id))
      .where(eq(estimate.userId, userId))
      .limit(1),
    db
      .select({
        pdfDownloadedAt: onboardingProgress.pdfDownloadedAt,
      })
      .from(onboardingProgress)
      .where(eq(onboardingProgress.userId, userId))
      .limit(1),
  ]);

  const hasEstimates = (estimateCount[0]?.total ?? 0) > 0;
  const done = new Set<OnboardingStepId>();

  if (hasEstimates) done.add("first-estimate");
  if (priceLine.length > 0) done.add("price-list");
  if (share.length > 0) done.add("share-link");
  if (progress[0]?.pdfDownloadedAt) done.add("pdf");

  const steps = ONBOARDING_STEPS.map((step) => ({
    ...step,
    done: done.has(step.id),
  }));
  const completed = steps.filter((step) => step.done).length;

  return {
    steps,
    completed,
    total: steps.length,
    complete: completed === steps.length,
    hasEstimates,
  };
}

/** Remember a successful authenticated PDF download; repeated calls keep it. */
export async function markPdfDownloaded(userId: string): Promise<void> {
  const now = new Date();

  await db
    .insert(onboardingProgress)
    .values({ userId, pdfDownloadedAt: now })
    .onConflictDoUpdate({
      target: onboardingProgress.userId,
      set: { pdfDownloadedAt: now, updatedAt: now },
    })
    .run();
}
