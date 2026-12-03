import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import type { PhotoKind } from "../photos/photo-kind";
import { client, siteObject } from "./clients-schema";
import { priceItem } from "./price-list-schema";
import { user } from "./schema";

/**
 * Estimate tables. Like the billing schema, they live beside the auth-owned
 * schema.ts because the auth generator rewrites that file wholesale.
 *
 * Totals are never stored: a line is quantity (thousandths) times unit price
 * (kopeck), and the route computes it from the rows with the pure totals
 * module. Timestamps are epoch milliseconds, matching the rest of the database.
 */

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
 * One contractor profile per user. It is stored apart from an estimate so a
 * change of phone or logo applies to every document at once. The logo lives in
 * the row as a data URL: no file is written to the filesystem or to public/.
 */
export const contractorProfile = sqliteTable(
  "contractor_profile",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    displayName: text("display_name").default("").notNull(),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    /**
     * The federal-subject code used by the public price index. Null means the
     * contractor has not opted in, so their catalogue never contributes.
     */
    region: text("region"),
    /** A validated PNG or JPEG data URL, at most 200 KB of decoded bytes. */
    logoDataUrl: text("logo_data_url"),
    /** The formal executor name printed in the requisites block. */
    legalName: text("legal_name"),
    /** Requisites; the document renders only the values that are filled in. */
    inn: text("inn"),
    ogrn: text("ogrn"),
    bankName: text("bank_name"),
    bankAccount: text("bank_account"),
    bankBik: text("bank_bik"),
    bankCorrAccount: text("bank_corr_account"),
    /** Default document terms; an estimate may override any of them. */
    termsIncluded: text("terms_included"),
    termsExcluded: text("terms_excluded"),
    termsDates: text("terms_dates"),
    termsPayment: text("terms_payment"),
    termsWarranty: text("terms_warranty"),
    termsForceMajeure: text("terms_force_majeure"),
    /** A validated PNG or JPEG data URL, same rules as the logo. */
    signatureDataUrl: text("signature_data_url"),
    stampDataUrl: text("stamp_data_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("contractor_profile_userId_unique").on(table.userId)],
);

export const estimate = sqliteTable(
  "estimate",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /**
     * The account that created the row when it differs from the owner: a team
     * member's own draft stays visible to them even before it is linked to an
     * object. Null means the owner created it, which is every legacy row.
     */
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    /** Document number as the contractor prints it, e.g. "12/2026". */
    number: text("number"),
    /** The document date; the UI edits a YYYY-MM-DD input and stores UTC. */
    documentDate: timestamp("document_date"),
    /** The date the offer stops being valid. */
    validUntil: timestamp("valid_until"),
    /** The linked client card; the text below is the document snapshot. */
    clientId: text("client_id").references(() => client.id, {
      onDelete: "set null",
    }),
    /** The linked object card; the text below is the document snapshot. */
    objectId: text("object_id").references(() => siteObject.id, {
      onDelete: "set null",
    }),
    clientName: text("client_name"),
    clientPhone: text("client_phone"),
    objectName: text("object_name"),
    address: text("address"),
    note: text("note"),
    /**
     * Per-estimate overrides of the profile's terms and requisites. Null means
     * "inherit from the profile"; an empty string is stored as null, so a term
     * can only be removed back to the profile value, never blanked silently.
     */
    legalName: text("legal_name"),
    inn: text("inn"),
    ogrn: text("ogrn"),
    bankName: text("bank_name"),
    bankAccount: text("bank_account"),
    bankBik: text("bank_bik"),
    bankCorrAccount: text("bank_corr_account"),
    termsIncluded: text("terms_included"),
    termsExcluded: text("terms_excluded"),
    termsDates: text("terms_dates"),
    termsPayment: text("terms_payment"),
    termsWarranty: text("terms_warranty"),
    termsForceMajeure: text("terms_force_majeure"),
    /** The lifecycle phase; a legacy or unknown value reads as `draft`. */
    status: text("status").default("draft").notNull(),
    /**
     * True when the document was assembled by the AI draft flow, in the web
     * editor or in Telegram. It is a review marker only: the estimate is still
     * an ordinary draft and sending stays a separate explicit action.
     */
    aiGenerated: integer("ai_generated", { mode: "boolean" })
      .default(false)
      .notNull(),
    /** Set when the estimate is first sent to the customer. */
    sentAt: timestamp("sent_at"),
    /** Set on the first recorded open of the public page. */
    viewedAt: timestamp("viewed_at"),
    /** Set when the customer approves the estimate. */
    approvedAt: timestamp("approved_at"),
    /** Set when the work is marked complete. */
    completedAt: timestamp("completed_at"),
    /** Set when the customer rejects the estimate; the reason sits beside it. */
    rejectedAt: timestamp("rejected_at"),
    rejectionReason: text("rejection_reason"),
    /** Archiving hides the estimate from the live list without deleting it. */
    archivedAt: timestamp("archived_at"),
    /**
     * The offer the document is showing: standard | comfort | premium. Works
     * are common; material and free lines carry a group and are counted only
     * when it matches. An unknown value reads as standard.
     */
    activeVariant: text("active_variant").default("standard").notNull(),
    /** One document-level adjustment: none | discount | markup. */
    adjustmentKind: text("adjustment_kind").default("none").notNull(),
    /** Integer basis points: 10% is 1000, 12.5% is 1250. */
    adjustmentBasisPoints: integer("adjustment_basis_points")
      .default(0)
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("estimate_userId_createdAt_idx").on(table.userId, table.createdAt),
    index("estimate_createdByUserId_idx").on(table.createdByUserId),
    index("estimate_userId_clientId_idx").on(table.userId, table.clientId),
    index("estimate_userId_objectId_idx").on(table.userId, table.objectId),
    index("estimate_userId_status_createdAt_idx").on(
      table.userId,
      table.status,
      table.createdAt,
    ),
  ],
);

export const estimateSection = sqliteTable(
  "estimate_section",
  {
    id: text("id").primaryKey(),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    position: integer("position").default(0).notNull(),
  },
  (table) => [
    index("estimate_section_estimateId_idx").on(
      table.estimateId,
      table.position,
    ),
  ],
);

export const estimateItem = sqliteTable(
  "estimate_item",
  {
    id: text("id").primaryKey(),
    sectionId: text("section_id")
      .notNull()
      .references(() => estimateSection.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    /** Integer thousandths: 12.5 units are stored as 12500. */
    quantityMilli: integer("quantity_milli").default(0).notNull(),
    /** Integer kopeck: 100 rubles is stored as 10000. */
    unitPriceMinor: integer("unit_price_minor").default(0).notNull(),
    /**
     * The price item this line was inserted from, if any. The line keeps its
     * own copy of name, unit and price, so a later price change never rewrites
     * an existing estimate. Legacy lines have no link.
     */
    priceItemId: text("price_item_id").references(() => priceItem.id, {
      onDelete: "set null",
    }),
    /**
     * work | material | free. Legacy lines are works: the column defaults to
     * "work", and a work/free line keeps the totals it always had.
     */
    kind: text("kind").default("work").notNull(),
    /**
     * For a material line, the work line whose quantity drives it. Null for a
     * work, a free line, or a material inserted on its own.
     */
    parentItemId: text("parent_item_id").references(
      (): AnySQLiteColumn => estimateItem.id,
      { onDelete: "cascade" },
    ),
    /** The material position a material line was inserted from, if any. */
    materialPriceItemId: text("material_price_item_id").references(
      () => priceItem.id,
      { onDelete: "set null" },
    ),
    /** Integer thousandths of material per one unit of the parent work. */
    normQuantityMilli: integer("norm_quantity_milli").default(0).notNull(),
    /** Integer basis points of waste: 10% is 1000. */
    wasteBasisPoints: integer("waste_basis_points").default(0).notNull(),
    /** Integer kopeck: the purchase price per unit, never shown to the client. */
    costPriceMinor: integer("cost_price_minor").default(0).notNull(),
    /**
     * standard | comfort | premium for a material or free line; null means the
     * line is common to every variant. A work ignores the column. The group is
     * part of the line's own snapshot, so a catalogue edit never moves it.
     */
    variantGroup: text("variant_group"),
    /**
     * Whether the line appears on the customer's page and PDF. A hidden line
     * is excluded from the client total but still counted in the cost.
     */
    clientVisible: integer("client_visible", { mode: "boolean" })
      .default(true)
      .notNull(),
    position: integer("position").default(0).notNull(),
  },
  (table) => [
    index("estimate_item_sectionId_idx").on(table.sectionId, table.position),
    index("estimate_item_parentItemId_idx").on(table.parentItemId),
  ],
);

/**
 * One actual purchase of material for an estimate. It is the fact side of the
 * plan-versus-fact comparison: the estimated purchase cost stays on the line
 * (cost_price_minor) and is never rewritten by a recorded fact. A row may
 * point at a material line or stand for the estimate as a whole (itemId null),
 * so a mixed purchase can still be recorded. Only the owner reads these rows;
 * they never enter the client document.
 */
export const estimateMaterialActual = sqliteTable(
  "estimate_material_actual",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** The material line the purchase belongs to; null means the estimate. */
    itemId: text("item_id").references(() => estimateItem.id, {
      onDelete: "set null",
    }),
    /** Integer kopeck actually paid. */
    amountMinor: integer("amount_minor").notNull(),
    /** The day the purchase was made; the UI edits UTC midnight. */
    spentAt: timestamp("spent_at").notNull(),
    supplier: text("supplier"),
    comment: text("comment").default("").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("estimate_material_actual_estimate_spent_idx").on(
      table.estimateId,
      table.spentAt,
    ),
    index("estimate_material_actual_itemId_idx").on(table.itemId),
    index("estimate_material_actual_userId_idx").on(table.userId),
  ],
);

/**
 * One photo report attached to an owned estimate, and optionally to one of its
 * sections or lines. The file itself lives under the writable upload directory;
 * the row keeps the storage key, the detected MIME and the byte size. Hidden
 * photos stay visible to the owner and are never returned through the share
 * token.
 */
export const estimateAttachment = sqliteTable(
  "estimate_attachment",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** Null for an estimate-level photo or after its section is deleted. */
    sectionId: text("section_id").references(() => estimateSection.id, {
      onDelete: "set null",
    }),
    /** Null for a section/estimate photo or after its line is deleted. */
    itemId: text("item_id").references(() => estimateItem.id, {
      onDelete: "set null",
    }),
    /** before | after | hidden_work | other. */
    kind: text("kind").$type<PhotoKind>().default("other").notNull(),
    /** A generated name inside the upload directory; never a user filename. */
    storageKey: text("storage_key").notNull(),
    /** The MIME detected from the bytes, not the browser's declaration. */
    mimeType: text("mime_type").notNull(),
    /** Decoded file size in bytes; the owner quota sums this column. */
    sizeBytes: integer("size_bytes").notNull(),
    clientVisible: integer("client_visible", { mode: "boolean" })
      .default(true)
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("estimate_attachment_storageKey_unique").on(table.storageKey),
    index("estimate_attachment_estimateId_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
    index("estimate_attachment_userId_idx").on(table.userId),
    index("estimate_attachment_estimate_visible_idx").on(
      table.estimateId,
      table.clientVisible,
    ),
  ],
);

/**
 * An immutable snapshot of a whole estimate. The document itself is stored as
 * JSON so a later edit or a hard delete of the live estimate cannot change
 * what was sent. The number is monotonic per estimate; the snapshot keeps the
 * live section and line identifiers, so comparisons and restores can match a
 * line across versions even after rows are recreated.
 */
export const estimateRevision = sqliteTable(
  "estimate_revision",
  {
    id: text("id").primaryKey(),
    /**
     * The live document this version belongs to. Null after the estimate is
     * hard-deleted: the snapshot itself survives, so an approval or an act
     * that references the version keeps its evidence. The number is still
     * monotonic per document while the document exists.
     */
    estimateId: text("estimate_id").references(() => estimate.id, {
      onDelete: "set null",
    }),
    /** The user who saved the version; author of the immutable snapshot. */
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 1, 2, 3… within one estimate. Never reused, even after a delete. */
    number: integer("number").notNull(),
    /** Optional human note; an empty string renders as "Версия N". */
    label: text("label").default("").notNull(),
    /** manual | send | approval | restore; approval snapshots are made on approval. */
    kind: text("kind").default("manual").notNull(),
    /** The active budget variant the snapshot was taken in. */
    variant: text("variant").default("standard").notNull(),
    /** The immutable EstimateRevisionSnapshot as JSON. */
    snapshot: text("snapshot").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("estimate_revision_estimate_number_unique").on(
      table.estimateId,
      table.number,
    ),
    index("estimate_revision_estimate_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
  ],
);

/**
 * One piece of approval evidence: a customer approved, rejected or asked a
 * question about one immutable version. Rows are append-only; a repeat of the
 * same approval is answered from the existing row, never inserted twice.
 *
 * The estimate id is nullable so the evidence survives a hard delete of the
 * live document; the revision snapshot it points at already does. The owner
 * and the revision stay required, because evidence without either is not
 * evidence. IP and user agent are the request's observed values, never the
 * browser's claims.
 */
export const estimateApproval = sqliteTable(
  "estimate_approval",
  {
    id: text("id").primaryKey(),
    /** Null after the live estimate is hard-deleted. */
    estimateId: text("estimate_id").references(() => estimate.id, {
      onDelete: "set null",
    }),
    /** The owner, so the proof can still be listed after a delete. */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    revisionId: text("revision_id")
      .notNull()
      .references(() => estimateRevision.id, { onDelete: "cascade" }),
    /** Denormalised for display when the live estimate is gone. */
    revisionNumber: integer("revision_number").notNull(),
    /** The budget variant that was approved, alongside the version. */
    variant: text("variant").default("standard").notNull(),
    /** approved | rejected | question; derived on the server from the intent. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    /** Optional; only used to send the customer a copy. */
    email: text("email"),
    comment: text("comment").default("").notNull(),
    /** The exact wording shown and the version it belonged to. */
    consentText: text("consent_text").notNull(),
    consentVersion: text("consent_version").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    /** Set for an approval only. */
    approvedAt: timestamp("approved_at"),
    /** Set for a rejection only; the reason sits in comment. */
    rejectedAt: timestamp("rejected_at"),
    createdAt: createdAt(),
  },
  (table) => [
    index("estimate_approval_estimate_created_idx").on(
      table.estimateId,
      table.createdAt,
    ),
    index("estimate_approval_revision_idx").on(table.revisionId),
    // Repeat approval of the same version is idempotent at the database level.
    uniqueIndex("estimate_approval_approved_revision_unique")
      .on(table.estimateId, table.revisionId)
      .where(sql`${table.kind} = 'approved'`),
  ],
);

/**
 * One opening of a public share link. It is an event, not a counter: the
 * owner's total is derived, so a repeat view is one more row rather than a
 * mutable column. Only the minimum needed to explain a view is kept — the
 * moment, the referring page, the user agent and a salted hash of the
 * address. The raw address is never stored, and the hash is not reversible
 * without the server secret.
 */
export const shareView = sqliteTable(
  "share_view",
  {
    id: text("id").primaryKey(),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    viewedAt: timestamp("viewed_at").notNull(),
    /** Bounded to a header-sized value; null when the browser sent none. */
    referrer: text("referrer"),
    userAgent: text("user_agent"),
    /** SHA-256 of the address under the share secret; null when unknown. */
    ipHash: text("ip_hash"),
  },
  (table) => [
    index("share_view_estimate_viewed_idx").on(
      table.estimateId,
      table.viewedAt,
    ),
  ],
);

/**
 * One public link to an estimate. Only the SHA-256 hash of the token is
 * stored, so the full URL is shown once when the link is issued. Revoking sets
 * `revokedAt`; the partial unique index allows one active link per estimate
 * while keeping the revoked rows as history. A link may also carry an expiry:
 * an expired row still occupies the active slot until it is reissued or
 * revoked, but it resolves as a 404.
 */
export const shareLink = sqliteTable(
  "share_link",
  {
    id: text("id").primaryKey(),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** Lowercase hex SHA-256 of the base64url token. */
    tokenHash: text("token_hash").notNull(),
    /**
     * signed (v2: row id + HMAC) or legacy (hash-only). A legacy row still
     * resolves, but its full URL cannot be reconstructed for a QR.
     */
    tokenFormat: text("token_format").default("legacy").notNull(),
    /**
     * What the link may be used for: all (the historic read/approve/pay
     * link), view only, or payment only. Existing and default links are
     * "all"; a narrower link is refused by the action it does not cover.
     */
    purpose: text("purpose").default("all").notNull(),
    createdAt: createdAt(),
    /** Null means the link never expires; an expired link reads as a 404. */
    expiresAt: timestamp("expires_at"),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => [
    uniqueIndex("share_link_tokenHash_unique").on(table.tokenHash),
    uniqueIndex("share_link_estimateId_active_unique")
      .on(table.estimateId)
      .where(sql`${table.revokedAt} is null`),
  ],
);
