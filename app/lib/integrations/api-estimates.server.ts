import { randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { findOwnedClient, findOwnedObject } from "../clients/clients.server";
import { db } from "../db/db.server";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { assertEstimateCreationAllowedInTransaction } from "../estimates/estimate-access.server";
import {
  getEstimateForUser,
  listEstimateSummariesKeyset,
  updateEstimateMeta,
  type EstimateDetail,
  type EstimateSummary,
} from "../estimates/estimates.server";
import {
  estimateStatusLabel,
  isEstimateStatus,
  normalizeEstimateStatus,
  type EstimateStatus,
} from "../estimates/status";
import { estimateTotalSql } from "../estimates/total-sql";
import type {
  ApiCreateEstimateInput,
  ApiUpdateEstimateInput,
} from "./api-inputs";
import { encodeCursor, type ListCursor } from "./cursor";

/**
 * The estimate half of the public API.
 *
 * Reading uses the list screen's summary query, so totals match the product.
 * Writing is deliberately narrow: create a document with its sections and
 * lines, or edit the document block. Status transitions and line-level edits
 * stay in the editor, where the domain machine validates them; an integration
 * cannot jump a draft to "approved" through a PATCH.
 *
 * Cost price and margin never leave this module: an API key is owner-scoped,
 * but an integrator is not necessarily entitled to the contractor's purchase
 * prices.
 */

export type ApiEstimateSummary = {
  id: string;
  title: string;
  number: string | null;
  status: EstimateStatus;
  statusLabel: string;
  clientId: string | null;
  objectId: string | null;
  clientName: string | null;
  objectName: string | null;
  totalMinor: number;
  sectionCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ApiEstimateLine = {
  id: string;
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
  totalMinor: number;
  kind: string;
  clientVisible: boolean;
  position: number;
};

export type ApiEstimateSection = {
  id: string;
  title: string;
  position: number;
  totalMinor: number;
  items: ApiEstimateLine[];
};

export type ApiEstimateDetail = ApiEstimateSummary & {
  clientPhone: string | null;
  address: string | null;
  documentDate: string | null;
  validUntil: string | null;
  note: string | null;
  activeVariant: string;
  subtotalMinor: number;
  adjustmentMinor: number;
  totalMinor: number;
  sentAt: string | null;
  viewedAt: string | null;
  approvedAt: string | null;
  completedAt: string | null;
  rejectedAt: string | null;
  archivedAt: string | null;
  sections: ApiEstimateSection[];
};

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function apiEstimateSummary(row: EstimateSummary): ApiEstimateSummary {
  return {
    id: row.id,
    title: row.title,
    number: row.number,
    status: row.status,
    statusLabel: estimateStatusLabel(row.status),
    clientId: row.clientId,
    objectId: row.objectId,
    clientName: row.clientName,
    objectName: row.objectName,
    totalMinor: row.totalMinor,
    sectionCount: row.sectionCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The detail mapper: no cost, no margin, no purchase price. */
export function apiEstimateDetail(row: EstimateDetail): ApiEstimateDetail {
  return {
    id: row.id,
    title: row.title,
    number: row.number,
    status: row.status,
    statusLabel: estimateStatusLabel(row.status),
    clientId: row.clientId,
    objectId: row.objectId,
    clientName: row.clientName,
    clientPhone: row.clientPhone,
    objectName: row.objectName,
    address: row.address,
    totalMinor: row.totalMinor,
    sectionCount: row.sectionCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    documentDate: iso(row.documentDate),
    validUntil: iso(row.validUntil),
    note: row.note,
    activeVariant: row.activeVariant,
    subtotalMinor: row.subtotalMinor,
    adjustmentMinor: row.adjustmentMinor,
    sentAt: iso(row.sentAt),
    viewedAt: iso(row.viewedAt),
    approvedAt: iso(row.approvedAt),
    completedAt: iso(row.completedAt),
    rejectedAt: iso(row.rejectedAt),
    archivedAt: iso(row.archivedAt),
    sections: row.sections.map((section) => ({
      id: section.id,
      title: section.title,
      position: section.position,
      totalMinor: section.totalMinor,
      items: section.items.map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
        totalMinor: item.totalMinor,
        kind: item.kind,
        clientVisible: item.clientVisible,
        position: item.position,
      })),
    })),
  };
}

export type ApiListResult = {
  data: ApiEstimateSummary[];
  nextCursor: string | null;
};

export async function listApiEstimates(
  userId: string,
  options: {
    status: string | null;
    limit: number;
    cursor: ListCursor | null;
  },
): Promise<{ ok: true; value: ApiListResult } | { ok: false; error: string }> {
  let status: EstimateStatus | undefined;

  if (options.status !== null && options.status !== "all") {
    if (!isEstimateStatus(options.status)) {
      return { ok: false, error: "Неизвестный статус сметы." };
    }

    status = options.status;
  }

  const page = await listEstimateSummariesKeyset(userId, {
    status,
    limit: options.limit,
    cursor: options.cursor,
  });

  return {
    ok: true,
    value: {
      data: page.items.map(apiEstimateSummary),
      nextCursor: page.next ? encodeCursor(page.next) : null,
    },
  };
}

export async function getApiEstimate(
  userId: string,
  estimateId: string,
): Promise<ApiEstimateDetail | null> {
  const row = await getEstimateForUser(userId, estimateId);

  return row ? apiEstimateDetail(row) : null;
}

export type CreateApiEstimateResult =
  | { ok: true; value: ApiEstimateDetail }
  | { ok: false; status: number; field?: string; error: string };

export async function createApiEstimate(
  userId: string,
  input: ApiCreateEstimateInput,
): Promise<CreateApiEstimateResult> {
  const entitlements = await getEntitlements(userId);
  const client = input.clientId
    ? await findOwnedClient(userId, input.clientId)
    : null;
  const object = input.objectId
    ? await findOwnedObject(userId, input.objectId)
    : null;

  if (input.clientId && !client) {
    return {
      ok: false,
      status: 400,
      field: "clientId",
      error: "Клиент не найден.",
    };
  }

  if (input.objectId && !object) {
    return {
      ok: false,
      status: 400,
      field: "objectId",
      error: "Объект не найден.",
    };
  }

  const id = randomUUID();
  const now = new Date();

  db.transaction((tx) => {
    assertEstimateCreationAllowedInTransaction(
      tx,
      userId,
      entitlements.limits.estimates,
    );

    tx.insert(estimate)
      .values({
        id,
        userId,
        title: input.title,
        number: input.number,
        documentDate: input.documentDate,
        validUntil: input.validUntil,
        clientId: input.clientId,
        objectId: input.objectId,
        clientName: client?.name ?? input.clientName,
        clientPhone: client?.phone ?? input.clientPhone,
        objectName: object?.name ?? input.objectName,
        address: object?.address ?? input.address,
        note: input.note,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    input.sections.forEach((section, sectionPosition) => {
      const sectionId = randomUUID();

      tx.insert(estimateSection)
        .values({
          id: sectionId,
          estimateId: id,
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

  const row = await getEstimateForUser(userId, id);

  if (!row) {
    return { ok: false, status: 500, error: "Смета не создалась." };
  }

  return { ok: true, value: apiEstimateDetail(row) };
}

export type UpdateApiEstimateResult =
  | { ok: true; value: ApiEstimateDetail }
  | { ok: false; status: number; field?: string; error: string };

export async function updateApiEstimate(
  userId: string,
  estimateId: string,
  patch: ApiUpdateEstimateInput,
): Promise<UpdateApiEstimateResult> {
  const current = await getEstimateForUser(userId, estimateId);

  if (!current) {
    return { ok: false, status: 404, error: "Смета не найдена." };
  }

  const updated = await updateEstimateMeta(userId, estimateId, {
    title: patch.title ?? current.title,
    number: patch.number === undefined ? current.number : patch.number,
    documentDate:
      patch.documentDate === undefined
        ? current.documentDate
        : patch.documentDate,
    validUntil:
      patch.validUntil === undefined ? current.validUntil : patch.validUntil,
    clientId: patch.clientId === undefined ? current.clientId : patch.clientId,
    objectId: patch.objectId === undefined ? current.objectId : patch.objectId,
    clientName:
      patch.clientName === undefined ? current.clientName : patch.clientName,
    clientPhone:
      patch.clientPhone === undefined ? current.clientPhone : patch.clientPhone,
    objectName:
      patch.objectName === undefined ? current.objectName : patch.objectName,
    address: patch.address === undefined ? current.address : patch.address,
    note: patch.note === undefined ? current.note : patch.note,
  });

  if (!updated) {
    return {
      ok: false,
      status: 400,
      error: "Клиент или объект не найден.",
    };
  }

  const row = await getEstimateForUser(userId, estimateId);

  if (!row) {
    return { ok: false, status: 404, error: "Смета не найдена." };
  }

  return { ok: true, value: apiEstimateDetail(row) };
}

export type ApiEstimateListView = {
  id: string;
  title: string;
  number: string | null;
  status: string;
  clientName: string | null;
  objectName: string | null;
  createdAt: Date;
  totalMinor: number;
};

/**
 * Rows for the CSV export. The same summary select and total formula power
 * it; the sheet is a view of the list, not a second calculation.
 */
export async function listApiEstimateRowsForCsv(
  userId: string,
  limit = 1_000,
): Promise<ApiEstimateListView[]> {
  const rows = await db
    .select({
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      status: estimate.status,
      clientName: estimate.clientName,
      objectName: estimate.objectName,
      createdAt: estimate.createdAt,
      totalMinor: estimateTotalSql,
    })
    .from(estimate)
    .leftJoin(estimateSection, eq(estimateSection.estimateId, estimate.id))
    .leftJoin(estimateItem, eq(estimateItem.sectionId, estimateSection.id))
    .where(eq(estimate.userId, userId))
    .groupBy(estimate.id)
    .orderBy(desc(estimate.createdAt), desc(estimate.id))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    number: row.number,
    status: normalizeEstimateStatus(row.status),
    clientName: row.clientName,
    objectName: row.objectName,
    createdAt: row.createdAt,
    totalMinor: Number(row.totalMinor ?? 0),
  }));
}
