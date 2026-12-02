import { randomUUID } from "node:crypto";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { assertEstimateCreationAllowedInTransaction } from "../estimates/estimate-access.server";
import { parseDateInput } from "../estimates/inputs";
import { computeEstimateDocument } from "../estimates/totals";
import type { DemoDraft } from "./draft";

function dateValue(value: string | null): Date | null {
  if (!value) return null;

  const parsed = parseDateInput(value);

  return parsed.ok ? parsed.value : null;
}

/**
 * Turn a validated demo payload into real rows. The caller has already proved
 * a session exists; this module still re-reads the owner from its argument,
 * checks the free limit inside the same transaction as the first insert, and
 * recomputes the document totals so a hand-written payload cannot overflow the
 * arithmetic later.
 */
export async function createEstimateFromDemoDraft(
  userId: string,
  draft: DemoDraft,
): Promise<string> {
  computeEstimateDocument(
    draft.sections.map((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
  );

  const entitlements = await getEntitlements(userId);
  const estimateId = randomUUID();

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );

    tx.insert(estimate)
      .values({
        id: estimateId,
        userId,
        title: draft.title,
        number: draft.number,
        documentDate: dateValue(draft.documentDate),
        validUntil: dateValue(draft.validUntil),
        clientName: draft.clientName,
        clientPhone: draft.clientPhone,
        objectName: draft.objectName,
        address: draft.address,
        note: draft.note,
      })
      .run();

    draft.sections.forEach((section, sectionPosition) => {
      const sectionId = randomUUID();

      tx.insert(estimateSection)
        .values({
          id: sectionId,
          estimateId,
          title: section.title,
          position: sectionPosition,
        })
        .run();

      section.items.forEach((item, itemPosition) => {
        tx.insert(estimateItem)
          .values({
            id: randomUUID(),
            sectionId,
            name: item.name,
            unit: item.unit,
            quantityMilli: item.quantityMilli,
            unitPriceMinor: item.unitPriceMinor,
            position: itemPosition,
          })
          .run();
      });
    });
  });

  return estimateId;
}
