import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { findOwnedClient, findOwnedObject } from "../clients/clients.server";
import { currentWorkspace } from "../team/workspace-context.server";
import { recordTeamActivity } from "../team/team.server";
import { estimateVisibilityCondition } from "../team/visibility";
import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem, workMaterial } from "../db/price-list-schema";
import {
  deletePhotoFiles,
  photoStorageKeysForEstimate,
} from "../photos/photos.server";
import { assertEstimateCreationAllowedInTransaction } from "./estimate-access.server";
import {
  DEFAULT_ITEM_UNIT,
  type EstimateItemInput,
  type EstimateMetaInput,
  type MaterialAttachmentInput,
} from "./inputs";
import {
  DEFAULT_ESTIMATE_LIST_QUERY,
  ESTIMATE_PAGE_SIZE,
  type EstimateListQuery,
  type EstimateListSort,
} from "./list-query";
import {
  ESTIMATE_STATUSES,
  normalizeEstimateStatus,
  type EstimateStatus,
} from "./status";
import { findEstimateTemplate } from "./templates";
import type { DocumentTermsInput } from "./terms";
import { estimateTotalSql as listTotal } from "./total-sql";
import {
  computeEstimateDocument,
  lineTotalMinor,
  materialQuantityMilli,
  type AdjustmentKind,
  type EstimateAdjustment,
} from "./totals";
import {
  computeVariantMoney,
  lineAppliesToVariant,
  readBudgetVariant,
  readVariantGroup,
  variantTotalsFromMoney,
  type BudgetVariant,
  type VariantTotalsMap,
} from "./variants";

export type EstimateRow = typeof estimate.$inferSelect;
export type EstimateSectionRow = typeof estimateSection.$inferSelect;
export type EstimateItemRow = typeof estimateItem.$inferSelect;

export type EstimateItem = EstimateItemRow & {
  /** The line's own price × quantity, even when hidden from the client. */
  totalMinor: number;
  /** What the line adds to the client's document: zero when hidden or grouped elsewhere. */
  clientTotalMinor: number;
  /** The contractor's purchase cost for this line. */
  costMinor: number;
  /** False when the line belongs to another budget variant. */
  includedInVariant: boolean;
};

export type EstimateSection = EstimateSectionRow & {
  items: EstimateItem[];
  /** What the section adds to the client's document. */
  totalMinor: number;
  costMinor: number;
};

export type EstimateSummary = {
  id: string;
  title: string;
  number: string | null;
  clientId: string | null;
  objectId: string | null;
  clientName: string | null;
  objectName: string | null;
  status: EstimateStatus;
  createdAt: Date;
  updatedAt: Date;
  sectionCount: number;
  totalMinor: number;
};

export type EstimateDetail = Omit<EstimateSummary, "totalMinor"> & {
  documentDate: Date | null;
  validUntil: Date | null;
  clientPhone: string | null;
  address: string | null;
  note: string | null;
  /** Per-estimate overrides; null inherits the profile value. */
  legalName: string | null;
  inn: string | null;
  ogrn: string | null;
  bankName: string | null;
  bankAccount: string | null;
  bankBik: string | null;
  bankCorrAccount: string | null;
  termsIncluded: string | null;
  termsExcluded: string | null;
  termsDates: string | null;
  termsPayment: string | null;
  termsWarranty: string | null;
  termsForceMajeure: string | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  approvedAt: Date | null;
  completedAt: Date | null;
  rejectedAt: Date | null;
  rejectionReason: string | null;
  archivedAt: Date | null;
  adjustment: EstimateAdjustment;
  /** The offer the document currently shows. */
  activeVariant: BudgetVariant;
  /** Side-by-side totals of all three offers over the same works. */
  variantTotals: VariantTotalsMap;
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  /** Internal purchase cost, hidden from the client and never stored. */
  costMinor: number;
  /** Client total minus cost; negative is possible and shown only to the owner. */
  marginMinor: number;
  sections: EstimateSection[];
};

export type ReorderDirection = "up" | "down";

/**
 * The member who creates a row, or null for the owner. Null keeps every legacy
 * row and every unit test on the owner's side of the visibility rule.
 */
function createdByFor(ownerId: string): string | null {
  const workspace = currentWorkspace();

  return workspace &&
    workspace.role !== "owner" &&
    workspace.ownerId === ownerId
    ? workspace.actorId
    : null;
}

type SectionWithItems = EstimateSectionRow & {
  items: EstimateItemRow[];
};

/**
 * Load the sections and lines of several estimates in two queries, then group
 * them by estimate. The list page and the editor use the same read shape, so
 * their totals cannot drift apart.
 */
async function loadSectionsByEstimate(
  estimateIds: readonly string[],
): Promise<Map<string, SectionWithItems[]>> {
  const byEstimate = new Map<string, SectionWithItems[]>();

  if (estimateIds.length === 0) return byEstimate;

  const sections = await db
    .select()
    .from(estimateSection)
    .where(inArray(estimateSection.estimateId, estimateIds))
    .orderBy(estimateSection.position, estimateSection.id);

  for (const section of sections) {
    const list = byEstimate.get(section.estimateId) ?? [];
    list.push({ ...section, items: [] });
    byEstimate.set(section.estimateId, list);
  }

  const sectionIds = sections.map((section) => section.id);

  if (sectionIds.length > 0) {
    const items = await db
      .select()
      .from(estimateItem)
      .where(inArray(estimateItem.sectionId, sectionIds))
      .orderBy(estimateItem.position, estimateItem.id);
    const sectionsById = new Map(
      sections.map((section) => [section.id, section]),
    );

    for (const item of items) {
      const section = sectionsById.get(item.sectionId);
      if (!section) continue;

      const list = byEstimate.get(section.estimateId) ?? [];
      const target = list.find((entry) => entry.id === section.id);
      target?.items.push(item);
    }
  }

  return byEstimate;
}

function adjustmentFromRow(row: EstimateRow): EstimateAdjustment {
  // The column is free text so a future kind cannot break the reader. Only the
  // two known non-none kinds carry a percentage.
  const kind: AdjustmentKind =
    row.adjustmentKind === "discount" || row.adjustmentKind === "markup"
      ? row.adjustmentKind
      : "none";

  return {
    kind,
    basisPoints: kind === "none" ? 0 : row.adjustmentBasisPoints,
  };
}

/**
 * Resolve the quantity of every line. A material attached to a work derives
 * its quantity from the work: work quantity × norm × (1 + waste). A standalone
 * material, a work and a free line keep the quantity typed into them.
 *
 * The derived number is never written back on read; it is recomputed from the
 * parent whenever the estimate is loaded, so changing the work quantity can
 * never leave a stale material behind.
 */
function resolveQuantities(
  items: readonly EstimateItemRow[],
): Map<string, number> {
  const quantities = new Map<string, number>();

  // Non-material lines first, so a material can look its parent up in one pass.
  for (const item of items) {
    if (item.kind === "material" && item.parentItemId) continue;

    quantities.set(item.id, item.quantityMilli);
  }

  const byId = new Map(items.map((item) => [item.id, item]));

  for (const item of items) {
    if (item.kind !== "material" || !item.parentItemId) continue;

    const parent = byId.get(item.parentItemId);
    const parentQuantity = parent
      ? (quantities.get(parent.id) ?? parent.quantityMilli)
      : item.quantityMilli;

    try {
      quantities.set(
        item.id,
        materialQuantityMilli(
          parentQuantity,
          item.normQuantityMilli,
          item.wasteBasisPoints,
        ),
      );
    } catch {
      // A corrupt norm or a quantity beyond the safe range must not take the
      // whole estimate down; the last stored quantity is still readable.
      quantities.set(item.id, item.quantityMilli);
    }
  }

  return quantities;
}

function safeMaterialQuantity(
  workQuantityMilli: number,
  normQuantityMilli: number,
  wasteBasisPoints: number,
  fallback: number,
): number {
  try {
    return materialQuantityMilli(
      workQuantityMilli,
      normQuantityMilli,
      wasteBasisPoints,
    );
  } catch {
    return fallback;
  }
}

function withTotals(
  sections: readonly SectionWithItems[],
  adjustment: EstimateAdjustment = { kind: "none", basisPoints: 0 },
  activeVariant: BudgetVariant = "standard",
): {
  sections: EstimateSection[];
  activeVariant: BudgetVariant;
  variantTotals: VariantTotalsMap;
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  costMinor: number;
  marginMinor: number;
} {
  const quantities = new Map<string, number>();

  for (const section of sections) {
    for (const [id, quantity] of resolveQuantities(section.items)) {
      quantities.set(id, quantity);
    }
  }

  const moneyLines = sections.map((section) => ({
    items: section.items.map((item) => ({
      kind: item.kind,
      variantGroup: item.variantGroup,
      quantityMilli: quantities.get(item.id) ?? item.quantityMilli,
      unitPriceMinor: item.unitPriceMinor,
      costPriceMinor: item.costPriceMinor,
      clientVisible: item.clientVisible,
    })),
  }));
  const variantMoney = computeVariantMoney(moneyLines, adjustment);

  return {
    activeVariant,
    variantTotals: variantTotalsFromMoney(variantMoney),
    subtotalMinor: variantMoney[activeVariant].subtotalMinor,
    adjustmentMinor: variantMoney[activeVariant].adjustmentMinor,
    totalMinor: variantMoney[activeVariant].totalMinor,
    costMinor: variantMoney[activeVariant].costMinor,
    marginMinor: variantMoney[activeVariant].marginMinor,
    sections: sections.map((section, sectionIndex) => {
      const sectionMoney = variantMoney[activeVariant].sections[sectionIndex];

      return {
        ...section,
        totalMinor: sectionMoney?.clientTotalMinor ?? 0,
        costMinor: sectionMoney?.costMinor ?? 0,
        items: section.items.map((item) => {
          const quantityMilli = quantities.get(item.id) ?? item.quantityMilli;
          const included = lineAppliesToVariant(item, activeVariant);
          const ownTotal = lineTotalMinor(quantityMilli, item.unitPriceMinor);

          return {
            ...item,
            quantityMilli,
            includedInVariant: included,
            totalMinor: ownTotal,
            clientTotalMinor: included && item.clientVisible ? ownTotal : 0,
            costMinor: lineTotalMinor(quantityMilli, item.costPriceMinor),
          };
        }),
      };
    }),
  };
}

/** True only for the owner; another user's estimate is indistinguishable from a missing one. */
export async function ownsEstimate(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  const visibility = estimateVisibilityCondition();
  const [row] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(
      and(
        eq(estimate.id, estimateId),
        eq(estimate.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  return Boolean(row);
}

/**
 * Whether the AI draft flow created this estimate. It is a display marker for
 * the editor; ownership is still checked, so a foreign row reads as false.
 */
export async function isAiGeneratedEstimate(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  const visibility = estimateVisibilityCondition();
  const [row] = await db
    .select({ aiGenerated: estimate.aiGenerated })
    .from(estimate)
    .where(
      and(
        eq(estimate.id, estimateId),
        eq(estimate.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  return row?.aiGenerated ?? false;
}

/**
 * The lifecycle phase alone, for guards that do not need the document body.
 * A missing or foreign row is null, exactly like the full reader.
 */
export async function getEstimateStatusForUser(
  userId: string,
  estimateId: string,
): Promise<EstimateStatus | null> {
  const [row] = await db
    .select({ status: estimate.status })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  return row ? normalizeEstimateStatus(row.status) : null;
}

/** The row's revision, used by the offline draft's conflict guard. */
export async function getEstimateUpdatedAt(
  userId: string,
  estimateId: string,
): Promise<Date | null> {
  const visibility = estimateVisibilityCondition();
  const [row] = await db
    .select({ updatedAt: estimate.updatedAt })
    .from(estimate)
    .where(
      and(
        eq(estimate.id, estimateId),
        eq(estimate.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  return row?.updatedAt ?? null;
}

/** Bump the document revision after a child-row edit. */
async function touchEstimate(estimateId: string): Promise<void> {
  await db
    .update(estimate)
    .set({ updatedAt: new Date() })
    .where(eq(estimate.id, estimateId))
    .run();
}

async function findOwnedSection(
  userId: string,
  estimateId: string,
  sectionId: string,
): Promise<EstimateSectionRow | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const [row] = await db
    .select()
    .from(estimateSection)
    .where(
      and(
        eq(estimateSection.id, sectionId),
        eq(estimateSection.estimateId, estimateId),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function findOwnedItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<EstimateItemRow | null> {
  const section = await findOwnedSection(userId, estimateId, sectionId);

  if (!section) return null;

  const [row] = await db
    .select()
    .from(estimateItem)
    .where(
      and(eq(estimateItem.id, itemId), eq(estimateItem.sectionId, sectionId)),
    )
    .limit(1);

  return row ?? null;
}

/** The item fields a draft guard compares against. Null means missing/foreign. */
export async function readEstimateItemValues(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<EstimateItemInput | null> {
  const item = await findOwnedItem(userId, estimateId, sectionId, itemId);

  if (!item) return null;

  return {
    name: item.name,
    unit: item.unit,
    quantityMilli: item.quantityMilli,
    unitPriceMinor: item.unitPriceMinor,
  };
}

export type EstimateListPage = {
  items: EstimateSummary[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

/**
 * The list total, computed by SQLite from the stored lines. A line is
 * thousandths times kopeck, rounded half up once, exactly as
 * `lineTotalMinor` does; the document adjustment is then applied to the
 * subtotal once. Keeping the same formula here means the list never reads
 * every section and line just to show a number.
 */
const listStatusRank = sql`case ${estimate.status}
  ${sql.join(
    ESTIMATE_STATUSES.map((status, rank) => sql`when ${status} then ${rank}`),
    sql` `,
  )}
  else 99
end`;

function startOfUtcDay(date: string): Date {
  return new Date(date + "T00:00:00.000Z");
}

function startOfNextUtcDay(date: string): Date {
  const start = startOfUtcDay(date);
  start.setUTCDate(start.getUTCDate() + 1);

  return start;
}

/**
 * One place where URL filters become SQL. The search folds case with the
 * `casefold` function registered on the connection, and every condition stays
 * scoped to the owner.
 */
function estimateListConditions(
  userId: string,
  query: EstimateListQuery,
): SQL[] {
  const conditions: SQL[] = [eq(estimate.userId, userId)];
  const visibility = estimateVisibilityCondition();

  if (visibility) conditions.push(visibility);

  // Asking for the archive status means the archive scope; otherwise the two
  // filters apply together, so «Черновик» inside «Только архив» matches
  // nothing instead of silently dropping the scope.
  const scope = query.status === "archived" ? "archived" : query.scope;

  if (scope === "active") {
    conditions.push(ne(estimate.status, "archived"));
  } else if (scope === "archived") {
    conditions.push(eq(estimate.status, "archived"));
  }

  if (query.status !== "all") {
    conditions.push(eq(estimate.status, query.status));
  }

  if (query.from !== null) {
    conditions.push(gte(estimate.createdAt, startOfUtcDay(query.from)));
  }

  if (query.to !== null) {
    conditions.push(lt(estimate.createdAt, startOfNextUtcDay(query.to)));
  }

  if (query.search.length > 0) {
    const needle = query.search.toLowerCase();
    const match = or(
      ...[
        estimate.title,
        estimate.number,
        estimate.clientName,
        estimate.objectName,
        estimate.address,
      ].map((column) => sql`instr(casefold(${column}), ${needle}) > 0`),
    );

    if (match) conditions.push(match);
  }

  return conditions;
}

function estimateListOrder(sort: EstimateListSort): SQL[] {
  const newest = [desc(estimate.createdAt), desc(estimate.id)];

  switch (sort) {
    case "oldest":
      return [asc(estimate.createdAt), asc(estimate.id)];
    case "amount":
      return [sql`${listTotal} desc`, ...newest];
    case "status":
      return [sql`${listStatusRank} asc`, ...newest];
    case "newest":
    default:
      return newest;
  }
}

/** Money that left the aggregate must still be a safe integer. */
function safeAggregate(value: unknown): number {
  const amount = Number(value ?? 0);

  if (!Number.isSafeInteger(amount)) {
    throw new Error("Estimate total is outside the safe integer range.");
  }

  return amount;
}

async function selectEstimateSummaries(
  conditions: SQL[],
  sort: EstimateListSort,
  limit?: number,
  offset = 0,
): Promise<EstimateSummary[]> {
  const statement = db
    .select({
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      clientId: estimate.clientId,
      objectId: estimate.objectId,
      clientName: estimate.clientName,
      objectName: estimate.objectName,
      status: estimate.status,
      createdAt: estimate.createdAt,
      updatedAt: estimate.updatedAt,
      sectionCount: sql<number>`count(distinct ${estimateSection.id})`,
      totalMinor: listTotal,
    })
    .from(estimate)
    .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
    .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
    .where(and(...conditions))
    .groupBy(estimate.id)
    .orderBy(...estimateListOrder(sort))
    .$dynamic();

  const rows =
    limit === undefined
      ? await statement
      : await statement.limit(limit).offset(offset);

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    number: row.number,
    clientId: row.clientId,
    objectId: row.objectId,
    clientName: row.clientName,
    objectName: row.objectName,
    status: normalizeEstimateStatus(row.status),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sectionCount: safeAggregate(row.sectionCount),
    totalMinor: safeAggregate(row.totalMinor),
  }));
}

/**
 * The legacy read: every estimate the user owns, including archived rows,
 * newest first. It no longer loads sections or lines — the total comes from
 * SQL — and the paged list below is what the screen uses.
 */
export async function listEstimates(
  userId: string,
): Promise<EstimateSummary[]> {
  const query: EstimateListQuery = {
    ...DEFAULT_ESTIMATE_LIST_QUERY,
    scope: "all",
  };

  return selectEstimateSummaries(
    estimateListConditions(userId, query),
    query.sort,
  );
}

/**
 * One bounded page for the list screen. The count and the page are separate
 * queries; a page beyond the last one is clamped so a stale link still shows
 * rows instead of an empty screen.
 */
export async function listEstimatePage(
  userId: string,
  query: EstimateListQuery,
): Promise<EstimateListPage> {
  const conditions = estimateListConditions(userId, query);
  const [totals] = await db
    .select({ total: count() })
    .from(estimate)
    .where(and(...conditions));
  const total = totals?.total ?? 0;
  const pageCount = Math.ceil(total / ESTIMATE_PAGE_SIZE);
  const page = pageCount === 0 ? 1 : Math.min(query.page, pageCount);
  const items = await selectEstimateSummaries(
    conditions,
    query.sort,
    ESTIMATE_PAGE_SIZE,
    (page - 1) * ESTIMATE_PAGE_SIZE,
  );

  return { items, total, page, pageSize: ESTIMATE_PAGE_SIZE, pageCount };
}

export type EstimateKeysetPage = {
  items: EstimateSummary[];
  /** Null when this page reached the end. */
  next: { at: number; id: string } | null;
};

/**
 * A keyset page for the public API. It uses the same summary select and the
 * same SQL total as the list screen, so an integration and the UI cannot
 * disagree about a total. The cursor is the last row's createdAt plus id;
 * newest first, archived rows included unless a status filter says otherwise.
 */
export async function listEstimateSummariesKeyset(
  userId: string,
  filter: {
    status?: EstimateStatus;
    cursor?: { at: number; id: string } | null;
    limit: number;
  },
): Promise<EstimateKeysetPage> {
  const conditions: SQL[] = [eq(estimate.userId, userId)];

  if (filter.status) conditions.push(eq(estimate.status, filter.status));

  if (filter.cursor) {
    const at = new Date(filter.cursor.at);

    conditions.push(
      or(
        lt(estimate.createdAt, at),
        and(eq(estimate.createdAt, at), lt(estimate.id, filter.cursor.id)),
      )!,
    );
  }

  const rows = await selectEstimateSummaries(
    conditions,
    "newest",
    filter.limit + 1,
  );
  const page = rows.slice(0, filter.limit);
  const last = page.at(-1);

  return {
    items: page,
    next:
      rows.length > filter.limit && last
        ? { at: last.createdAt.getTime(), id: last.id }
        : null,
  };
}

/**
 * One estimate with its sections and lines, scoped to the owner. Null means
 * unknown or somebody else's row; the caller turns both into a 404.
 */
export async function getEstimateForUser(
  userId: string,
  estimateId: string,
): Promise<EstimateDetail | null> {
  const visibility = estimateVisibilityCondition();
  const [row] = await db
    .select()
    .from(estimate)
    .where(
      and(
        eq(estimate.id, estimateId),
        eq(estimate.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  if (!row) return null;

  const sectionsByEstimate = await loadSectionsByEstimate([row.id]);
  const sections = sectionsByEstimate.get(row.id) ?? [];
  const adjustment = adjustmentFromRow(row);
  const activeVariant = readBudgetVariant(row.activeVariant);
  const totals = withTotals(sections, adjustment, activeVariant);

  return {
    id: row.id,
    title: row.title,
    number: row.number,
    clientId: row.clientId,
    objectId: row.objectId,
    clientName: row.clientName,
    objectName: row.objectName,
    status: normalizeEstimateStatus(row.status),
    documentDate: row.documentDate,
    validUntil: row.validUntil,
    clientPhone: row.clientPhone,
    address: row.address,
    note: row.note,
    legalName: row.legalName,
    inn: row.inn,
    ogrn: row.ogrn,
    bankName: row.bankName,
    bankAccount: row.bankAccount,
    bankBik: row.bankBik,
    bankCorrAccount: row.bankCorrAccount,
    termsIncluded: row.termsIncluded,
    termsExcluded: row.termsExcluded,
    termsDates: row.termsDates,
    termsPayment: row.termsPayment,
    termsWarranty: row.termsWarranty,
    termsForceMajeure: row.termsForceMajeure,
    sentAt: row.sentAt,
    viewedAt: row.viewedAt,
    approvedAt: row.approvedAt,
    completedAt: row.completedAt,
    rejectedAt: row.rejectedAt,
    rejectionReason: row.rejectionReason,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sectionCount: sections.length,
    adjustment,
    activeVariant,
    variantTotals: totals.variantTotals,
    subtotalMinor: totals.subtotalMinor,
    adjustmentMinor: totals.adjustmentMinor,
    totalMinor: totals.totalMinor,
    costMinor: totals.costMinor,
    marginMinor: totals.marginMinor,
    sections: totals.sections,
  };
}

/**
 * Create a blank estimate and return its identifier for the redirect. The
 * free limit is counted and the row inserted in one synchronous transaction,
 * so no route and no concurrent create can bypass it.
 */
export async function createEstimate(
  userId: string,
  title = "Новая смета",
): Promise<string> {
  const entitlements = await getEntitlements(userId);
  const id = randomUUID();
  const createdBy = createdByFor(userId);

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );
    tx.insert(estimate)
      .values({ id, userId, title, createdByUserId: createdBy })
      .run();

    if (createdBy) {
      recordTeamActivity(tx, {
        ownerId: userId,
        actorUserId: createdBy,
        action: "estimate.created",
        subjectType: "estimate",
        subjectId: id,
      });
    }
  });

  return id;
}

/**
 * Create an estimate from one of the built-in templates: the template's
 * sections and lines are copied into new rows, so later edits never touch the
 * template. An unknown template id returns null. The free limit is counted
 * inside the same transaction as the first insert, exactly like a blank
 * estimate, so a template cannot slip past the paywall.
 */
export async function createEstimateFromTemplate(
  userId: string,
  templateId: string,
): Promise<string | null> {
  const template = findEstimateTemplate(templateId);

  if (!template) return null;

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
        title: template.title,
        createdByUserId: createdByFor(userId),
      })
      .run();

    template.sections.forEach((section, sectionPosition) => {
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

/**
 * Delete one estimate the user owns. The foreign key cascades remove its
 * sections, lines and photo rows; the photo files are unlinked after the row
 * is gone. False means unknown or foreign, which the route reports as 404
 * rather than 403.
 */
export async function deleteEstimate(
  userId: string,
  estimateId: string,
): Promise<boolean> {
  if (!(await ownsEstimate(userId, estimateId))) return false;

  const photoKeys = await photoStorageKeysForEstimate(estimateId);
  const result = await db
    .delete(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .run();

  if (result.changes === 0) return false;

  await deletePhotoFiles(photoKeys);

  return true;
}

/**
 * Save the document block. False means unknown or foreign, never forbidden.
 *
 * The two links are optional on the input: a caller that predates the cards
 * (or an offline copy) omits them and keeps the stored link untouched. When a
 * link actually changes, the card's current name, phone and address are copied
 * into the document text; keeping the same link lets the owner edit that text
 * as a snapshot without renaming the card.
 */
export async function updateEstimateMeta(
  userId: string,
  estimateId: string,
  input: EstimateMetaInput,
): Promise<boolean> {
  const [current] = await db
    .select({
      clientId: estimate.clientId,
      objectId: estimate.objectId,
    })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  if (!current) return false;

  const clientId =
    input.clientId === undefined ? current.clientId : input.clientId;
  const objectId =
    input.objectId === undefined ? current.objectId : input.objectId;
  let clientName = input.clientName;
  let clientPhone = input.clientPhone;
  let objectName = input.objectName;
  let address = input.address;

  if (clientId !== current.clientId && clientId !== null) {
    const card = await findOwnedClient(userId, clientId);

    if (!card) return false;

    clientName = card.name;
    clientPhone = card.phone;
  }

  if (objectId !== current.objectId && objectId !== null) {
    const card = await findOwnedObject(userId, objectId);

    if (!card) return false;

    objectName = card.name;
    address = card.address;
  }

  await db
    .update(estimate)
    .set({
      title: input.title,
      number: input.number,
      documentDate: input.documentDate,
      validUntil: input.validUntil,
      clientId,
      objectId,
      clientName,
      clientPhone,
      objectName,
      address,
      note: input.note,
    })
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

/**
 * Save the estimate's terms/requisites overrides. Null means "inherit from the
 * profile"; the parser already trimmed every blank field to null.
 */
export async function updateEstimateTerms(
  userId: string,
  estimateId: string,
  input: DocumentTermsInput,
): Promise<boolean> {
  if (!(await ownsEstimate(userId, estimateId))) return false;

  const fields = [
    "legalName",
    "inn",
    "ogrn",
    "bankName",
    "bankAccount",
    "bankBik",
    "bankCorrAccount",
    "termsIncluded",
    "termsExcluded",
    "termsDates",
    "termsPayment",
    "termsWarranty",
    "termsForceMajeure",
  ] as const;
  const values: Record<string, string | null> = {};

  for (const field of fields) values[field] = input[field] ?? null;

  await db
    .update(estimate)
    .set(values)
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

/** Save the one document-level discount or markup. */
export async function setEstimateAdjustment(
  userId: string,
  estimateId: string,
  adjustment: EstimateAdjustment,
): Promise<boolean> {
  // Validate the kind and the range before touching the row.
  computeEstimateDocument([], adjustment);

  if (!(await ownsEstimate(userId, estimateId))) return false;

  await db
    .update(estimate)
    .set({
      adjustmentKind: adjustment.kind,
      adjustmentBasisPoints: adjustment.basisPoints,
    })
    .where(eq(estimate.id, estimateId))
    .run();

  return true;
}

async function nextSectionPosition(estimateId: string): Promise<number> {
  const [last] = await db
    .select({ position: estimateSection.position })
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, estimateId))
    .orderBy(desc(estimateSection.position))
    .limit(1);

  return (last?.position ?? -1) + 1;
}

/** Append a section. Null means unknown or foreign estimate. */
export async function addSection(
  userId: string,
  estimateId: string,
  title = "Новый раздел",
): Promise<string | null> {
  if (!(await ownsEstimate(userId, estimateId))) return null;

  const id = randomUUID();

  await db
    .insert(estimateSection)
    .values({
      id,
      estimateId,
      title,
      position: await nextSectionPosition(estimateId),
    })
    .run();

  await touchEstimate(estimateId);

  return id;
}

export async function renameSection(
  userId: string,
  estimateId: string,
  sectionId: string,
  title: string,
): Promise<boolean> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return false;

  await db
    .update(estimateSection)
    .set({ title })
    .where(eq(estimateSection.id, sectionId))
    .run();

  await touchEstimate(estimateId);

  return true;
}

export async function deleteSection(
  userId: string,
  estimateId: string,
  sectionId: string,
): Promise<boolean> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return false;

  await db
    .delete(estimateSection)
    .where(eq(estimateSection.id, sectionId))
    .run();

  await touchEstimate(estimateId);

  return true;
}

/**
 * Move a section one step. Reassigns the whole ordered list's positions so a
 * legacy duplicate position cannot make the swap a no-op.
 */
export async function moveSection(
  userId: string,
  estimateId: string,
  sectionId: string,
  direction: ReorderDirection,
): Promise<boolean> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return false;

  const rows = await db
    .select({ id: estimateSection.id })
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, estimateId))
    .orderBy(estimateSection.position, estimateSection.id);
  const index = rows.findIndex((row) => row.id === sectionId);
  const target = direction === "up" ? index - 1 : index + 1;

  if (index < 0 || target < 0 || target >= rows.length) return true;

  const reordered = [...rows];
  [reordered[index], reordered[target]] = [
    reordered[target]!,
    reordered[index]!,
  ];

  db.transaction((tx) => {
    reordered.forEach((row, position) => {
      tx.update(estimateSection)
        .set({ position })
        .where(eq(estimateSection.id, row.id))
        .run();
    });
  });

  await touchEstimate(estimateId);

  return true;
}

async function nextItemPosition(sectionId: string): Promise<number> {
  const [last] = await db
    .select({ position: estimateItem.position })
    .from(estimateItem)
    .where(eq(estimateItem.sectionId, sectionId))
    .orderBy(desc(estimateItem.position))
    .limit(1);

  return (last?.position ?? -1) + 1;
}

/** Append a line. Null means the section is unknown, foreign or off-estimate. */
export async function addItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  input: EstimateItemInput = {
    name: "Новая позиция",
    unit: DEFAULT_ITEM_UNIT,
    quantityMilli: 0,
    unitPriceMinor: 0,
  },
): Promise<string | null> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return null;

  const id = randomUUID();

  await db
    .insert(estimateItem)
    .values({
      id,
      sectionId,
      name: input.name,
      unit: input.unit,
      quantityMilli: input.quantityMilli,
      unitPriceMinor: input.unitPriceMinor,
      // A blank line typed by the owner is a free line. A line inserted from
      // a work position is a work; keep the two distinguishable for the
      // variants and packages that come later.
      kind: "free",
      variantGroup: readVariantGroup(input.variantGroup),
      position: await nextItemPosition(sectionId),
    })
    .run();

  await touchEstimate(estimateId);

  return id;
}

/**
 * Append a line from the owner's price list. The line copies the name, unit
 * and price and keeps only a nullable link to the catalogue position, so a
 * later price change never rewrites an estimate.
 *
 * A work brings its configured materials along: each one becomes a material
 * line after the work, linked to it and carrying its own snapshot of name,
 * unit, client price, purchase cost, norm and waste. A material inserted on
 * its own becomes a standalone material line with no parent. Archived
 * positions are not offered, and a foreign or missing position is the same
 * 404.
 */
export async function insertPriceItemLine(
  userId: string,
  estimateId: string,
  sectionId: string,
  priceItemId: string,
): Promise<string | null> {
  if (!(await findOwnedSection(userId, estimateId, sectionId))) return null;

  const [template] = await db
    .select({
      id: priceItem.id,
      kind: priceItem.kind,
      name: priceItem.name,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
      costMinor: priceItem.costMinor,
    })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.id, priceItemId),
        eq(priceItem.userId, userId),
        isNull(priceItem.archivedAt),
      ),
    )
    .limit(1);

  if (!template) return null;

  const startPosition = await nextItemPosition(sectionId);
  const lineId = randomUUID();
  const isMaterial = template.kind === "material";

  const materials = isMaterial
    ? []
    : await db
        .select({
          materialPriceItemId: priceItem.id,
          name: priceItem.name,
          unit: priceItem.unit,
          priceMinor: priceItem.priceMinor,
          costMinor: priceItem.costMinor,
          normQuantityMilli: workMaterial.normQuantityMilli,
          wasteBasisPoints: workMaterial.wasteBasisPoints,
          costOverrideMinor: workMaterial.costMinor,
        })
        .from(workMaterial)
        .innerJoin(
          priceItem,
          eq(workMaterial.materialPriceItemId, priceItem.id),
        )
        .where(
          and(
            eq(workMaterial.workPriceItemId, template.id),
            eq(priceItem.userId, userId),
            eq(priceItem.kind, "material"),
            isNull(priceItem.archivedAt),
          ),
        )
        .orderBy(workMaterial.position, workMaterial.id);

  db.transaction((tx) => {
    tx.insert(estimateItem)
      .values({
        id: lineId,
        sectionId,
        name: template.name,
        unit: template.unit,
        quantityMilli: 1_000,
        unitPriceMinor: template.priceMinor,
        priceItemId: template.id,
        kind: isMaterial ? "material" : "work",
        materialPriceItemId: isMaterial ? template.id : null,
        costPriceMinor: template.costMinor,
        normQuantityMilli: 0,
        wasteBasisPoints: 0,
        clientVisible: true,
        position: startPosition,
      })
      .run();

    materials.forEach((material, index) => {
      const costMinor = material.costOverrideMinor ?? material.costMinor;

      tx.insert(estimateItem)
        .values({
          id: randomUUID(),
          sectionId,
          name: material.name,
          unit: material.unit,
          quantityMilli: safeMaterialQuantity(
            1_000,
            material.normQuantityMilli,
            material.wasteBasisPoints,
            0,
          ),
          unitPriceMinor: material.priceMinor,
          priceItemId: null,
          kind: "material",
          parentItemId: lineId,
          materialPriceItemId: material.materialPriceItemId,
          costPriceMinor: costMinor,
          normQuantityMilli: material.normQuantityMilli,
          wasteBasisPoints: material.wasteBasisPoints,
          clientVisible: true,
          position: startPosition + index + 1,
        })
        .run();
    });
  });

  return lineId;
}

/**
 * Attach one material position to an existing work line. The material is
 * inserted directly below the work and its quantity follows the work from
 * then on. A material cannot carry another material, and a foreign, archived
 * or non-material position is the same 404.
 */
export type AttachMaterialResult =
  | { ok: true; id: string }
  | { ok: false; reason: "missing" | "overflow" };

export async function attachMaterialToItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
  materialPriceItemId: string,
  input: MaterialAttachmentInput,
): Promise<AttachMaterialResult> {
  const parent = await findOwnedItem(userId, estimateId, sectionId, itemId);

  if (!parent || parent.kind === "material") {
    return { ok: false, reason: "missing" };
  }

  const [material] = await db
    .select({
      id: priceItem.id,
      name: priceItem.name,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
      costMinor: priceItem.costMinor,
    })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.id, materialPriceItemId),
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "material"),
        isNull(priceItem.archivedAt),
      ),
    )
    .limit(1);

  if (!material) return { ok: false, reason: "missing" };

  const id = randomUUID();
  let quantityMilli: number;

  try {
    quantityMilli = materialQuantityMilli(
      parent.quantityMilli,
      input.normQuantityMilli,
      input.wasteBasisPoints,
    );
  } catch {
    return { ok: false, reason: "overflow" };
  }

  db.transaction((tx) => {
    const later = tx
      .select({ id: estimateItem.id })
      .from(estimateItem)
      .where(eq(estimateItem.sectionId, sectionId))
      .orderBy(estimateItem.position, estimateItem.id)
      .all();

    later.forEach((row, position) => {
      if (position > parent.position) {
        tx.update(estimateItem)
          .set({ position: position + 1 })
          .where(eq(estimateItem.id, row.id))
          .run();
      }
    });

    tx.insert(estimateItem)
      .values({
        id,
        sectionId,
        name: material.name,
        unit: material.unit,
        quantityMilli,
        unitPriceMinor: material.priceMinor,
        priceItemId: null,
        kind: "material",
        parentItemId: parent.id,
        materialPriceItemId: material.id,
        costPriceMinor: material.costMinor,
        normQuantityMilli: input.normQuantityMilli,
        wasteBasisPoints: input.wasteBasisPoints,
        clientVisible: true,
        position: parent.position + 1,
      })
      .run();
  });

  return { ok: true, id };
}

export async function saveItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
  input: EstimateItemInput,
): Promise<boolean> {
  const existing = await findOwnedItem(userId, estimateId, sectionId, itemId);

  if (!existing) return false;

  // The line's kind is fixed at insertion: a work with materials must not
  // silently turn into a material, and a legacy line must stay a work.
  const isMaterial = existing.kind === "material";
  const normQuantityMilli = isMaterial
    ? (input.normQuantityMilli ?? existing.normQuantityMilli)
    : 0;
  const wasteBasisPoints = isMaterial
    ? (input.wasteBasisPoints ?? existing.wasteBasisPoints)
    : 0;
  // Only a material or a free line can belong to a variant group; a work is
  // common to every offer. A caller that omits the field keeps the stored
  // group, so an old form cannot silently reset it.
  const isWork = existing.kind === "work";
  const variantGroup = isWork
    ? null
    : input.variantGroup === undefined
      ? existing.variantGroup
      : readVariantGroup(input.variantGroup);

  let quantityMilli = input.quantityMilli;

  if (isMaterial && existing.parentItemId) {
    const [parent] = await db
      .select({ quantityMilli: estimateItem.quantityMilli })
      .from(estimateItem)
      .where(eq(estimateItem.id, existing.parentItemId))
      .limit(1);

    if (parent) {
      quantityMilli = safeMaterialQuantity(
        parent.quantityMilli,
        normQuantityMilli,
        wasteBasisPoints,
        existing.quantityMilli,
      );
    }
  }

  await db
    .update(estimateItem)
    .set({
      name: input.name,
      unit: input.unit,
      quantityMilli,
      unitPriceMinor: input.unitPriceMinor,
      normQuantityMilli,
      wasteBasisPoints,
      costPriceMinor: input.costPriceMinor ?? existing.costPriceMinor,
      clientVisible: input.clientVisible ?? existing.clientVisible,
      variantGroup,
    })
    .where(eq(estimateItem.id, itemId))
    .run();

  await touchEstimate(estimateId);

  return true;
}

export async function deleteItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<boolean> {
  if (!(await findOwnedItem(userId, estimateId, sectionId, itemId))) {
    return false;
  }

  // The parent link was added by ALTER TABLE, which cannot carry a cascading
  // foreign key, so the material lines are removed here first.
  db.transaction((tx) => {
    tx.delete(estimateItem).where(eq(estimateItem.parentItemId, itemId)).run();
    tx.delete(estimateItem).where(eq(estimateItem.id, itemId)).run();
  });

  await touchEstimate(estimateId);

  return true;
}

/** Move a line one step and normalise the positions of its section. */
export async function moveItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
  direction: ReorderDirection,
): Promise<boolean> {
  if (!(await findOwnedItem(userId, estimateId, sectionId, itemId))) {
    return false;
  }

  const rows = await db
    .select({ id: estimateItem.id })
    .from(estimateItem)
    .where(eq(estimateItem.sectionId, sectionId))
    .orderBy(estimateItem.position, estimateItem.id);
  const index = rows.findIndex((row) => row.id === itemId);
  const target = direction === "up" ? index - 1 : index + 1;

  if (index < 0 || target < 0 || target >= rows.length) return true;

  const reordered = [...rows];
  [reordered[index], reordered[target]] = [
    reordered[target]!,
    reordered[index]!,
  ];

  db.transaction((tx) => {
    reordered.forEach((row, position) => {
      tx.update(estimateItem)
        .set({ position })
        .where(eq(estimateItem.id, row.id))
        .run();
    });
  });

  await touchEstimate(estimateId);

  return true;
}

/** Copy a line directly below the source. Null means unknown or foreign. */
export async function duplicateItem(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
): Promise<string | null> {
  const item = await findOwnedItem(userId, estimateId, sectionId, itemId);

  if (!item) return null;

  const rows = await db
    .select({ id: estimateItem.id })
    .from(estimateItem)
    .where(eq(estimateItem.sectionId, sectionId))
    .orderBy(estimateItem.position, estimateItem.id);
  const index = rows.findIndex((row) => row.id === itemId);
  const newId = randomUUID();
  const { id: _id, sectionId: _sectionId, ...copy } = item;

  db.transaction((tx) => {
    for (let position = rows.length - 1; position > index; position -= 1) {
      tx.update(estimateItem)
        .set({ position: position + 1 })
        .where(eq(estimateItem.id, rows[position]!.id))
        .run();
    }

    tx.insert(estimateItem)
      .values({
        ...copy,
        id: newId,
        sectionId,
        position: Math.max(0, index) + 1,
      })
      .run();
  });

  await touchEstimate(estimateId);

  return newId;
}

/**
 * Copy a whole estimate: document fields, sections, lines and the adjustment.
 * The copy gets a "(копия)" suffix so the list can tell the two apart; every
 * other document field is preserved. Null means unknown or foreign.
 */
export async function duplicateEstimate(
  userId: string,
  estimateId: string,
): Promise<string | null> {
  const visibility = estimateVisibilityCondition();
  const [source] = await db
    .select()
    .from(estimate)
    .where(
      and(
        eq(estimate.id, estimateId),
        eq(estimate.userId, userId),
        ...(visibility ? [visibility] : []),
      ),
    )
    .limit(1);

  if (!source) return null;

  // A copy is a new estimate: the free limit applies after ownership passes,
  // so a foreign or missing id stays an indistinguishable 404. The limit is
  // resolved outside the transaction; the count and the copy share one.
  const entitlements = await getEntitlements(userId);

  const sections = await db
    .select()
    .from(estimateSection)
    .where(eq(estimateSection.estimateId, estimateId))
    .orderBy(estimateSection.position, estimateSection.id);
  const sectionIds = sections.map((section) => section.id);
  const items =
    sectionIds.length === 0
      ? []
      : await db
          .select()
          .from(estimateItem)
          .where(inArray(estimateItem.sectionId, sectionIds))
          .orderBy(estimateItem.position, estimateItem.id);

  const copyId = randomUUID();
  const {
    id: _sourceId,
    createdAt: _sourceCreatedAt,
    updatedAt: _sourceUpdatedAt,
    ...sourceFields
  } = source;
  const sectionIdMap = new Map(
    sections.map((section) => [section.id, randomUUID()]),
  );

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );
    tx.insert(estimate)
      .values({
        ...sourceFields,
        id: copyId,
        createdByUserId: createdByFor(userId),
        title: `${source.title} (копия)`,
        // A copy starts a fresh lifecycle: it has never been sent, approved
        // or archived, whatever the source row was.
        status: "draft",
        sentAt: null,
        viewedAt: null,
        approvedAt: null,
        completedAt: null,
        rejectedAt: null,
        rejectionReason: null,
        archivedAt: null,
      })
      .run();

    for (const section of sections) {
      const { id, estimateId: _estimateId, ...sectionFields } = section;

      tx.insert(estimateSection)
        .values({
          ...sectionFields,
          id: sectionIdMap.get(id)!,
          estimateId: copyId,
        })
        .run();
    }

    // Material lines point at their parent line, so the copy needs a map from
    // the source id to the new one; a dangling link would lose the derivation.
    const itemIdMap = new Map(items.map((item) => [item.id, randomUUID()]));

    for (const item of items) {
      const { id, sectionId, parentItemId, ...itemFields } = item;
      const copiedSectionId = sectionIdMap.get(sectionId);

      if (!copiedSectionId) continue;

      tx.insert(estimateItem)
        .values({
          ...itemFields,
          id: itemIdMap.get(id)!,
          sectionId: copiedSectionId,
          parentItemId: parentItemId
            ? (itemIdMap.get(parentItemId) ?? null)
            : null,
        })
        .run();
    }
  });

  return copyId;
}
