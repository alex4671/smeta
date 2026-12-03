import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { estimate, estimateRevision } from "./estimates-schema";
import { user } from "./schema";

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .$onUpdate(() => new Date())
    .notNull();

/**
 * A contract of work formed from one immutable estimate revision.
 *
 * The document body — parties, subject, amount, section summary, terms,
 * requisites and signature images — is copied once into the JSON snapshot.
 * Its SHA-256 is stored beside it, and neither is ever rewritten: signing adds
 * evidence columns, termination adds its own status and reason, and a later
 * estimate edit cannot change a document the customer already received.
 *
 * The estimate id is nullable so the snapshot survives a hard delete of the
 * live document; the revision is required, because a contract without the
 * version it was formed from is not evidence. The printed number is sequential
 * per owner and document year, like the invoice and the act.
 */
export const estimateContract = sqliteTable(
  "estimate_contract",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null after the live estimate is hard-deleted; the snapshot stays. */
    estimateId: text("estimate_id").references(() => estimate.id, {
      onDelete: "set null",
    }),
    /** The immutable version the contract was formed from. */
    revisionId: text("revision_id")
      .notNull()
      .references(() => estimateRevision.id, { onDelete: "cascade" }),
    /** Denormalised for display and numbering after a delete. */
    revisionNumber: integer("revision_number").notNull(),
    /** Printed number, e.g. "ДГ-2026-0001"; unique within the owner. */
    number: text("number").notNull(),
    /** The day the contract was formed. */
    documentDate: timestamp("document_date").notNull(),
    /** issued (awaiting signature) | signed | terminated. */
    status: text("status").default("issued").notNull(),
    /** SHA-256 of the exact stored snapshot text. */
    contentHash: text("content_hash").notNull(),
    /** The immutable ContractSnapshot as JSON. */
    snapshot: text("snapshot").notNull(),

    /** Signature evidence, filled once when the customer signs. */
    signerName: text("signer_name"),
    signerPhone: text("signer_phone"),
    signerEmail: text("signer_email"),
    /** click | otp. */
    signatureMethod: text("signature_method"),
    signedAt: timestamp("signed_at"),
    signatureIp: text("signature_ip"),
    signatureUserAgent: text("signature_user_agent"),
    /** The exact wording the signer accepted and its version. */
    consentText: text("consent_text"),
    consentVersion: text("consent_version"),
    /** SHA-256 over the document hash plus the evidence fields. */
    signatureHash: text("signature_hash"),

    /** Termination is a separate status and never rewrites the signature. */
    terminatedAt: timestamp("terminated_at"),
    terminationReason: text("termination_reason"),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("estimate_contract_userId_number_unique").on(
      table.userId,
      table.number,
    ),
    // One contract per version: forming it twice returns the same document.
    uniqueIndex("estimate_contract_estimate_revision_unique").on(
      table.estimateId,
      table.revisionId,
    ),
    index("estimate_contract_estimate_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
    index("estimate_contract_userId_status_idx").on(table.userId, table.status),
    index("estimate_contract_revision_idx").on(table.revisionId),
  ],
);

/**
 * One one-time code issued for a contract signature by email.
 *
 * Only an HMAC of the code is stored, so a database read cannot recover a
 * usable code. A challenge expires after ten minutes, allows a small number of
 * attempts, and is consumed by the first successful signature; the contract
 * evidence keeps the method and email, while this row keeps the attempt trail.
 */
export const contractSignatureCode = sqliteTable(
  "contract_signature_code",
  {
    id: text("id").primaryKey(),
    contractId: text("contract_id")
      .notNull()
      .references(() => estimateContract.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The address the code was sent to, normalised to lower case. */
    email: text("email").notNull(),
    /** HMAC-SHA256 of the contract id and the code. */
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    /** Failed attempts; the challenge dies at the configured limit. */
    attempts: integer("attempts").default(0).notNull(),
    consumedAt: timestamp("consumed_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("contract_signature_code_contract_created_idx").on(
      table.contractId,
      table.createdAt,
    ),
    index("contract_signature_code_userId_idx").on(table.userId),
  ],
);
