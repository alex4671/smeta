/**
 * Persistence and ownership for the procurement list. Every write is scoped
 * to the owner, so a foreign estimate and a missing one are the same 404.
 *
 * The state row is keyed by the material line, not by its position or name.
 * Editing the work quantity or renaming the line therefore keeps the mark;
 * deleting the line clears the foreign key but keeps the row and its offers,
 * and the page renders it as removed from the estimate.
 */
import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import {
  estimateProcurementItem,
  estimateProcurementOffer,
} from "../db/procurement-schema";
import { priceItem } from "../db/price-list-schema";
import { materialQuantityMilli } from "../estimates/totals";
import type {
  ProcurementCatalogEntry,
  ProcurementItemInput,
  ProcurementOfferInput,
} from "./procurement";

export type ProcurementStateRow = typeof estimateProcurementItem.$inferSelect;
export type ProcurementOfferRow = typeof estimateProcurementOffer.$inferSelect;

export type ProcurementState = {
  rows: ProcurementStateRow[];
  offers: ProcurementOfferRow[];
};

export async function listProcurementState(
  userId: string,
  estimateId: string,
): Promise<ProcurementState> {
  const [rows, offers] = await Promise.all([
    db
      .select()
      .from(estimateProcurementItem)
      .where(
        and(
          eq(estimateProcurementItem.userId, userId),
          eq(estimateProcurementItem.estimateId, estimateId),
        ),
      ),
    db
      .select()
      .from(estimateProcurementOffer)
      .where(
        and(
          eq(estimateProcurementOffer.userId, userId),
          eq(estimateProcurementOffer.estimateId, estimateId),
        ),
      )
      .orderBy(
        estimateProcurementOffer.priceMinor,
        estimateProcurementOffer.supplier,
      ),
  ]);

  return { rows, offers };
}

/**
 * The live category and supplier of the catalogue positions a material line
 * points at. A deleted position simply has no entry, and the line falls back
 * to "no supplier / no category" rather than breaking the list.
 */
export async function loadProcurementCatalog(
  userId: string,
  ids: readonly (string | null)[],
): Promise<Map<string, ProcurementCatalogEntry>> {
  const unique = [
    ...new Set(ids.filter((id): id is string => typeof id === "string")),
  ];

  if (unique.length === 0) return new Map();

  const rows = await db
    .select({
      id: priceItem.id,
      category: priceItem.category,
      supplier: priceItem.supplier,
    })
    .from(priceItem)
    .where(and(eq(priceItem.userId, userId), inArray(priceItem.id, unique)));

  return new Map(
    rows.map((row) => [
      row.id,
      { category: row.category, supplier: row.supplier },
    ]),
  );
}

type ProcurementTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

type OwnedMaterialLine = {
  id: string;
  name: string;
  unit: string;
  kind: string;
  parentItemId: string | null;
  quantityMilli: number;
  normQuantityMilli: number;
  wasteBasisPoints: number;
  materialPriceItemId: string | null;
  priceItemId: string | null;
};

/** Find a material line of an owned estimate inside the caller's transaction. */
function findOwnedMaterialLine(
  tx: ProcurementTransaction,
  userId: string,
  estimateId: string,
  itemId: string,
): OwnedMaterialLine | null {
  const [owned] = tx
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1)
    .all();

  if (!owned) return null;

  const [line] = tx
    .select({
      id: estimateItem.id,
      name: estimateItem.name,
      unit: estimateItem.unit,
      kind: estimateItem.kind,
      parentItemId: estimateItem.parentItemId,
      quantityMilli: estimateItem.quantityMilli,
      normQuantityMilli: estimateItem.normQuantityMilli,
      wasteBasisPoints: estimateItem.wasteBasisPoints,
      materialPriceItemId: estimateItem.materialPriceItemId,
      priceItemId: estimateItem.priceItemId,
    })
    .from(estimateItem)
    .innerJoin(estimateSection, eq(estimateItem.sectionId, estimateSection.id))
    .where(
      and(
        eq(estimateItem.id, itemId),
        eq(estimateSection.estimateId, estimateId),
      ),
    )
    .limit(1)
    .all();

  if (!line || line.kind !== "material") return null;

  return line;
}

function catalogSnapshot(
  tx: ProcurementTransaction,
  userId: string,
  line: OwnedMaterialLine,
): ProcurementCatalogEntry {
  const priceId = line.materialPriceItemId ?? line.priceItemId;

  if (!priceId) return { category: "", supplier: null };

  const [entry] = tx
    .select({
      category: priceItem.category,
      supplier: priceItem.supplier,
    })
    .from(priceItem)
    .where(and(eq(priceItem.id, priceId), eq(priceItem.userId, userId)))
    .limit(1)
    .all();

  return entry
    ? { category: entry.category, supplier: entry.supplier }
    : { category: "", supplier: null };
}

/** The live quantity of the line, recomputed from its work when it has one. */
function snapshotQuantity(
  tx: ProcurementTransaction,
  line: OwnedMaterialLine,
): number {
  if (!line.parentItemId) return line.quantityMilli;

  const [parent] = tx
    .select({ quantityMilli: estimateItem.quantityMilli })
    .from(estimateItem)
    .where(eq(estimateItem.id, line.parentItemId))
    .limit(1)
    .all();

  if (!parent) return line.quantityMilli;

  try {
    return materialQuantityMilli(
      parent.quantityMilli,
      line.normQuantityMilli,
      line.wasteBasisPoints,
    );
  } catch {
    return line.quantityMilli;
  }
}

function insertStateRow(
  tx: ProcurementTransaction,
  userId: string,
  estimateId: string,
  line: OwnedMaterialLine,
  values: {
    status: string;
    quantityMilli: number | null;
    supplier: string | null;
    note: string;
  },
): string {
  const id = randomUUID();
  const catalog = catalogSnapshot(tx, userId, line);

  tx.insert(estimateProcurementItem)
    .values({
      id,
      userId,
      estimateId,
      itemId: line.id,
      status: values.status,
      quantityMilli: values.quantityMilli,
      supplier: values.supplier,
      note: values.note,
      snapshotName: line.name,
      snapshotUnit: line.unit,
      snapshotCategory: catalog.category,
      snapshotSupplier: catalog.supplier,
      snapshotQuantityMilli: values.quantityMilli ?? snapshotQuantity(tx, line),
    })
    .run();

  return id;
}

function findStateRow(
  tx: ProcurementTransaction,
  estimateId: string,
  itemId: string,
): ProcurementStateRow | null {
  const row = tx
    .select()
    .from(estimateProcurementItem)
    .where(
      and(
        eq(estimateProcurementItem.estimateId, estimateId),
        eq(estimateProcurementItem.itemId, itemId),
      ),
    )
    .limit(1)
    .get();

  return row ?? null;
}

export type SaveProcurementResult = "ok" | "not_found";

/**
 * Save one row's decision. The line check and the write share a transaction,
 * so a foreign line cannot slip in between them and a deleted line cannot be
 * re-created by a stale form: it is a 404 instead.
 */
export async function saveProcurementItem(
  userId: string,
  estimateId: string,
  itemId: string,
  input: ProcurementItemInput,
): Promise<SaveProcurementResult> {
  let outcome: SaveProcurementResult = "not_found";

  db.transaction((tx) => {
    const line = findOwnedMaterialLine(tx, userId, estimateId, itemId);

    if (!line) return;

    const catalog = catalogSnapshot(tx, userId, line);
    const existing = findStateRow(tx, estimateId, itemId);

    if (existing) {
      tx.update(estimateProcurementItem)
        .set({
          status: input.status,
          quantityMilli: input.quantityMilli,
          supplier: input.supplier,
          note: input.note,
          snapshotName: line.name,
          snapshotUnit: line.unit,
          snapshotCategory: catalog.category,
          snapshotSupplier: catalog.supplier,
          snapshotQuantityMilli:
            input.quantityMilli ?? snapshotQuantity(tx, line),
        })
        .where(eq(estimateProcurementItem.id, existing.id))
        .run();
    } else {
      insertStateRow(tx, userId, estimateId, line, input);
    }

    outcome = "ok";
  });

  return outcome;
}

export type AddProcurementOfferResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_found" };

/** Add a manually typed supplier price to an owned material line. */
export async function addProcurementOffer(
  userId: string,
  estimateId: string,
  itemId: string,
  input: ProcurementOfferInput,
): Promise<AddProcurementOfferResult> {
  let outcome: AddProcurementOfferResult = {
    ok: false,
    reason: "not_found",
  };

  db.transaction((tx) => {
    const line = findOwnedMaterialLine(tx, userId, estimateId, itemId);

    if (!line) return;

    const stateId =
      findStateRow(tx, estimateId, itemId)?.id ??
      insertStateRow(tx, userId, estimateId, line, {
        status: "needed",
        quantityMilli: null,
        supplier: null,
        note: "",
      });
    const id = randomUUID();

    tx.insert(estimateProcurementOffer)
      .values({
        id,
        userId,
        estimateId,
        procurementItemId: stateId,
        supplier: input.supplier,
        priceMinor: input.priceMinor,
        note: input.note,
      })
      .run();

    outcome = { ok: true, id };
  });

  return outcome;
}

/** Delete an offer of an owned estimate; another user's row is untouched. */
export async function deleteProcurementOffer(
  userId: string,
  estimateId: string,
  offerId: string,
): Promise<boolean> {
  const result = await db
    .delete(estimateProcurementOffer)
    .where(
      and(
        eq(estimateProcurementOffer.id, offerId),
        eq(estimateProcurementOffer.estimateId, estimateId),
        eq(estimateProcurementOffer.userId, userId),
      ),
    )
    .run();

  return result.changes > 0;
}

/**
 * Pick a manual offer as the row's supplier. The offer must belong to the
 * same estimate and to the same owner.
 */
export async function chooseProcurementOffer(
  userId: string,
  estimateId: string,
  offerId: string,
): Promise<boolean> {
  let chosen = false;

  db.transaction((tx) => {
    const [offer] = tx
      .select({
        id: estimateProcurementOffer.id,
        procurementItemId: estimateProcurementOffer.procurementItemId,
        supplier: estimateProcurementOffer.supplier,
        priceMinor: estimateProcurementOffer.priceMinor,
      })
      .from(estimateProcurementOffer)
      .where(
        and(
          eq(estimateProcurementOffer.id, offerId),
          eq(estimateProcurementOffer.estimateId, estimateId),
          eq(estimateProcurementOffer.userId, userId),
        ),
      )
      .limit(1)
      .all();

    if (!offer) return;

    const [item] = tx
      .select({ itemId: estimateProcurementItem.itemId })
      .from(estimateProcurementItem)
      .where(
        and(
          eq(estimateProcurementItem.id, offer.procurementItemId),
          eq(estimateProcurementItem.estimateId, estimateId),
          eq(estimateProcurementItem.userId, userId),
        ),
      )
      .limit(1)
      .all();

    if (!item) return;

    tx.update(estimateProcurementItem)
      .set({ supplier: offer.supplier })
      .where(
        and(
          eq(estimateProcurementItem.id, offer.procurementItemId),
          eq(estimateProcurementItem.estimateId, estimateId),
          eq(estimateProcurementItem.userId, userId),
        ),
      )
      .run();

    // The chosen supplier price becomes the planned purchase cost, so the
    // comparison changes the row total and the margin instead of only a label.
    if (item.itemId) {
      // The line is reached through its section, so prove that chain still
      // belongs to this owner and estimate before writing a money row.
      const [owned] = tx
        .select({ id: estimateItem.id })
        .from(estimateItem)
        .innerJoin(
          estimateSection,
          eq(estimateSection.id, estimateItem.sectionId),
        )
        .innerJoin(estimate, eq(estimate.id, estimateSection.estimateId))
        .where(
          and(
            eq(estimateItem.id, item.itemId),
            eq(estimate.id, estimateId),
            eq(estimate.userId, userId),
          ),
        )
        .limit(1)
        .all();

      if (owned) {
        tx.update(estimateItem)
          .set({ costPriceMinor: offer.priceMinor })
          .where(eq(estimateItem.id, owned.id))
          .run();
      }
    }

    chosen = true;
  });

  return chosen;
}
