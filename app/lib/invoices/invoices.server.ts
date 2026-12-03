import { randomUUID } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { findOwnedClient } from "../clients/clients.server";
import { db } from "../db/db.server";
import { estimate } from "../db/estimates-schema";
import { invoice } from "../db/invoices-schema";
import { getEstimateForUser } from "../estimates/estimates.server";
import type { PdfEstimateSource } from "../estimates/pdf-view";
import { revisionSnapshotToPdfSource } from "../estimates/revisions";
import { getEstimateRevisionForUser } from "../estimates/revisions.server";
import {
  getActiveShareLink,
  issueShareLink,
} from "../estimates/share-token.server";
import { getProfileForUser } from "../profile/profile.server";
import {
  buildDefaultInvoicePurpose,
  buildInvoiceSnapshot,
  formatInvoiceNumber,
  nextInvoiceSequence,
  type InvoiceIssueInput,
} from "./invoice";

export { parseInvoiceSnapshot } from "./invoice";

/**
 * Persistence and ownership for invoices.
 *
 * An invoice is written from the live estimate or from one immutable revision.
 * The amount is copied once and never recomputed on read, so the document the
 * customer received cannot change after a later edit. The number is chosen
 * inside the same synchronous transaction that inserts the row; the unique
 * index on owner plus number is the second guard.
 */

export type InvoiceRow = typeof invoice.$inferSelect;

export type InvoiceIssueResult =
  | { ok: true; invoice: InvoiceRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "revision_not_found" };

export type InvoiceCancelResult =
  | { ok: true; invoice: InvoiceRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "not_cancelable" };

export type IssueInvoiceInput = InvoiceIssueInput;

function startOfUtcDay(value: Date): Date {
  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
}

export async function listInvoices(
  userId: string,
  estimateId: string,
): Promise<InvoiceRow[]> {
  return db
    .select()
    .from(invoice)
    .where(and(eq(invoice.userId, userId), eq(invoice.estimateId, estimateId)))
    .orderBy(
      desc(invoice.documentDate),
      desc(invoice.createdAt),
      desc(invoice.number),
    );
}

export async function getInvoiceForUser(
  userId: string,
  estimateId: string,
  invoiceId: string,
): Promise<InvoiceRow | null> {
  const [row] = await db
    .select()
    .from(invoice)
    .where(
      and(
        eq(invoice.id, invoiceId),
        eq(invoice.estimateId, estimateId),
        eq(invoice.userId, userId),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * Issue one invoice. A foreign estimate, a foreign revision and a missing row
 * are all `not_found`, so the route can answer one 404 without leaking which
 * of them it was.
 */
export async function issueInvoice(
  userId: string,
  estimateId: string,
  input: IssueInvoiceInput,
): Promise<InvoiceIssueResult> {
  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return { ok: false, reason: "not_found" };

  let document: PdfEstimateSource = detail;
  let amountMinor = detail.totalMinor;
  let revisionId: string | null = null;
  let revisionNumber: number | null = null;

  if (input.revisionId) {
    const entry = await getEstimateRevisionForUser(
      userId,
      estimateId,
      input.revisionId,
    );

    if (!entry) return { ok: false, reason: "revision_not_found" };

    revisionId = entry.revision.id;
    revisionNumber = entry.revision.number;
    document = revisionSnapshotToPdfSource(entry.snapshot);
    amountMinor = entry.snapshot.totals.totalMinor;
  }

  // The document text wins; the linked card fills a missing buyer only. The
  // text is what the estimate printed, so a renamed card never rewrites it.
  if ((!document.clientName || !document.clientPhone) && detail.clientId) {
    const card = await findOwnedClient(userId, detail.clientId);

    document = {
      ...document,
      clientName: document.clientName ?? card?.name ?? null,
      clientPhone: document.clientPhone ?? card?.phone ?? null,
    };
  }

  const profile = await getProfileForUser(userId);
  const snapshot = buildInvoiceSnapshot(document, profile, revisionNumber);
  const documentDate = startOfUtcDay(input.documentDate ?? new Date());
  const purpose =
    input.purpose && input.purpose.trim().length > 0
      ? input.purpose.trim()
      : buildDefaultInvoicePurpose(document);
  const id = randomUUID();
  let inserted = false;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const existing = tx
      .select({ number: invoice.number })
      .from(invoice)
      .where(eq(invoice.userId, userId))
      .all();
    const sequence = nextInvoiceSequence(
      existing.map((row) => row.number),
      documentDate,
    );

    tx.insert(invoice)
      .values({
        id,
        userId,
        estimateId,
        revisionId,
        number: formatInvoiceNumber(sequence, documentDate),
        documentDate,
        amountMinor,
        purpose,
        status: "issued",
        snapshot: JSON.stringify(snapshot),
      })
      .run();

    inserted = true;
  });

  if (!inserted) return { ok: false, reason: "not_found" };

  const created = await getInvoiceForUser(userId, estimateId, id);

  if (!created) return { ok: false, reason: "not_found" };

  // The invoice QR points at the public estimate page, so a fresh estimate
  // gets its stable signed link here instead of printing a missing QR.
  if (!(await getActiveShareLink(estimateId))) {
    await issueShareLink(userId, estimateId);
  }

  return { ok: true, invoice: created };
}

/**
 * Withdraw an issued invoice. A canceled or paid document is not cancelable
 * again; the row stays for the history and the PDF still downloads.
 */
export async function cancelInvoice(
  userId: string,
  estimateId: string,
  invoiceId: string,
): Promise<InvoiceCancelResult> {
  const row = await getInvoiceForUser(userId, estimateId, invoiceId);

  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "issued") return { ok: false, reason: "not_cancelable" };

  await db
    .update(invoice)
    .set({ status: "canceled" })
    .where(
      and(
        eq(invoice.id, invoiceId),
        eq(invoice.estimateId, estimateId),
        eq(invoice.userId, userId),
      ),
    )
    .run();

  const canceled = await getInvoiceForUser(userId, estimateId, invoiceId);

  return canceled
    ? { ok: true, invoice: canceled }
    : { ok: false, reason: "not_found" };
}
