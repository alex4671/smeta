import { randomUUID } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  contractSignatureCode,
  estimateContract,
} from "../db/contracts-schema";
import { estimate } from "../db/estimates-schema";
import { getLatestApprovedApproval } from "../estimates/approval.server";
import { getEstimateForUser } from "../estimates/estimates.server";
import type { PdfEstimateSource } from "../estimates/pdf-view";
import {
  parseRevisionSnapshot,
  revisionSnapshotToPdfSource,
  type EstimateRevisionSnapshot,
} from "../estimates/revisions";
import {
  createEstimateRevision,
  getEstimateRevisionForUser,
  getLatestEstimateRevisionRow,
  type EstimateRevisionEntry,
} from "../estimates/revisions.server";
import {
  getActiveShareLink,
  issueShareLink,
} from "../estimates/share-token.server";
import { getProfileForUser } from "../profile/profile.server";
import { formatRub } from "../utils/money";
import {
  buildContractSnapshot,
  canSignContract,
  contractCodeFormat,
  contractEmailValid,
  formatContractNumber,
  nextContractSequence,
  parseContractSnapshot,
  readContractStatus,
  type ContractSignatureMethod,
} from "./contract";
import {
  CONTRACT_CODE_MAX_ATTEMPTS,
  CONTRACT_CODE_TTL_MS,
  contractCodeMatches,
  createContractCode,
  hashContractCode,
  hashContractSignature,
  hashContractSnapshot,
} from "./contract-hash.server";

/**
 * Persistence and evidence for contracts of work.
 *
 * Forming a contract reads an immutable estimate revision (the approved one,
 * otherwise the latest; a missing version is snapshotted once, like an act),
 * copies the parties and terms into the snapshot and stores its SHA-256. The
 * document is never rewritten: signing fills the evidence columns, termination
 * adds its own status and reason. A repeat signature returns the existing row,
 * so a double tap or a retried POST cannot create a second signature.
 */

export type ContractRow = typeof estimateContract.$inferSelect;
export type ContractCodeRow = typeof contractSignatureCode.$inferSelect;

export type ContractCreateResult =
  | { ok: true; contract: ContractRow; created: boolean }
  | { ok: false; reason: "not_found" | "missing_party" | "missing_revision" };

export type ContractSignResult =
  | { ok: true; contract: ContractRow; created: boolean }
  | {
      ok: false;
      reason:
        | "not_found"
        | "terminated"
        | "code_invalid"
        | "code_expired"
        | "missing_email";
    };

export type ContractCodeResult =
  | { ok: true; expiresAt: Date }
  | {
      ok: false;
      reason:
        | "not_found"
        | "already_signed"
        | "terminated"
        | "invalid_email"
        | "email_unavailable"
        | "email_failed";
    };

export type ContractTerminateResult =
  | { ok: true; contract: ContractRow; created: boolean }
  | { ok: false; reason: "not_found" };

export type ContractCodeDelivery = (input: {
  email: string;
  code: string;
  contractNumber: string;
  amountLabel: string;
  expiresAt: Date;
  expiresAtLabel: string;
}) => Promise<void>;

export type SignContractInput = {
  userId: string;
  estimateId: string;
  contractId: string;
  method: ContractSignatureMethod;
  name: string;
  phone: string;
  email: string | null;
  code: string | null;
  consentText: string;
  consentVersion: string;
  ipAddress: string | null;
  userAgent: string | null;
  now?: Date;
};

export type RequestContractCodeInput = {
  userId: string;
  estimateId: string;
  contractId: string;
  email: string;
};

function startOfUtcDay(value: Date): Date {
  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
}

function expiresLabel(value: Date): string {
  const hours = String(value.getUTCHours()).padStart(2, "0");
  const minutes = String(value.getUTCMinutes()).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");

  return (
    day +
    "." +
    month +
    "." +
    value.getUTCFullYear() +
    ", " +
    hours +
    ":" +
    minutes +
    " UTC"
  );
}

async function defaultDeliverCode(input: {
  email: string;
  code: string;
  contractNumber: string;
  amountLabel: string;
  expiresAt: Date;
  expiresAtLabel: string;
}): Promise<void> {
  const { deliverContractSignatureCode } = await import("./code-email.server");

  await deliverContractSignatureCode(input);
}

export async function listContracts(
  userId: string,
  estimateId: string,
): Promise<ContractRow[]> {
  return db
    .select()
    .from(estimateContract)
    .where(
      and(
        eq(estimateContract.userId, userId),
        eq(estimateContract.estimateId, estimateId),
      ),
    )
    .orderBy(desc(estimateContract.createdAt), desc(estimateContract.number));
}

/** The newest contract of an estimate, used by the public page. */
export async function getLatestContractForEstimate(
  estimateId: string,
): Promise<ContractRow | null> {
  const [row] = await db
    .select()
    .from(estimateContract)
    .where(eq(estimateContract.estimateId, estimateId))
    .orderBy(desc(estimateContract.createdAt), desc(estimateContract.number))
    .limit(1);

  return row ?? null;
}

export async function getContractForUser(
  userId: string,
  estimateId: string,
  contractId: string,
): Promise<ContractRow | null> {
  const [row] = await db
    .select()
    .from(estimateContract)
    .where(
      and(
        eq(estimateContract.id, contractId),
        eq(estimateContract.estimateId, estimateId),
        eq(estimateContract.userId, userId),
      ),
    )
    .limit(1);

  return row ?? null;
}

/** One contract behind a share link; the caller already resolved the token. */
export async function getContractForEstimate(
  estimateId: string,
  contractId: string,
): Promise<ContractRow | null> {
  const [row] = await db
    .select()
    .from(estimateContract)
    .where(
      and(
        eq(estimateContract.id, contractId),
        eq(estimateContract.estimateId, estimateId),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function getContractForRevision(
  estimateId: string,
  revisionId: string,
): Promise<ContractRow | null> {
  const [row] = await db
    .select()
    .from(estimateContract)
    .where(
      and(
        eq(estimateContract.estimateId, estimateId),
        eq(estimateContract.revisionId, revisionId),
      ),
    )
    .limit(1);

  return row ?? null;
}

type ContractBasis = {
  revision: EstimateRevisionEntry;
  document: PdfEstimateSource;
};

/**
 * The version a contract is formed from: the version the customer approved,
 * otherwise the latest saved version, otherwise a fresh snapshot of the live
 * document. Only forming a contract writes the missing snapshot.
 */
async function resolveContractBasis(
  userId: string,
  estimateId: string,
): Promise<ContractBasis | null> {
  const approved = await getLatestApprovedApproval(userId, estimateId);
  let entry: EstimateRevisionEntry | null = null;

  if (approved) {
    entry = await getEstimateRevisionForUser(
      userId,
      estimateId,
      approved.revisionId,
    );
  }

  if (!entry) {
    const latest = await getLatestEstimateRevisionRow(estimateId);
    const snapshot: EstimateRevisionSnapshot | null = latest
      ? parseRevisionSnapshot(latest.snapshot)
      : null;

    if (latest && snapshot) {
      entry = {
        revision: latest,
        snapshot,
        authorName: "",
      };
    }
  }

  if (!entry) {
    entry = await createEstimateRevision(userId, estimateId, {
      kind: "manual",
      label: "Версия для договора",
    });
  }

  if (!entry) return null;

  return {
    revision: entry,
    document: revisionSnapshotToPdfSource(entry.snapshot),
  };
}

export type CreateContractOptions = {
  now?: Date;
};

/**
 * Form one contract for the current basis. The same revision returns the
 * existing document instead of writing a second one; a newer revision forms a
 * new contract beside the old, which stays readable and signed as it was.
 */
export async function createContract(
  userId: string,
  estimateId: string,
  options: CreateContractOptions = {},
): Promise<ContractCreateResult> {
  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return { ok: false, reason: "not_found" };

  const basis = await resolveContractBasis(userId, estimateId);

  if (!basis) return { ok: false, reason: "missing_revision" };

  const existing = await getContractForRevision(
    estimateId,
    basis.revision.revision.id,
  );

  if (existing) return { ok: true, contract: existing, created: false };

  const profile = await getProfileForUser(userId);
  const now = options.now ?? new Date();
  const documentDate = startOfUtcDay(now);
  const id = randomUUID();
  let inserted = false;
  let failureReason: "missing_seller" | "missing_buyer" | null = null;

  db.transaction((tx) => {
    const [owned] = tx
      .select({ id: estimate.id })
      .from(estimate)
      .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
      .limit(1)
      .all();

    if (!owned) return;

    const numbers = tx
      .select({ number: estimateContract.number })
      .from(estimateContract)
      .where(eq(estimateContract.userId, userId))
      .all();
    const number = formatContractNumber(
      nextContractSequence(
        numbers.map((row) => row.number),
        documentDate,
      ),
      documentDate,
    );
    const built = buildContractSnapshot({
      document: basis.document,
      profile,
      revisionNumber: basis.revision.revision.number,
      number,
      documentDate,
      capturedAt: now,
    });

    if (!built.ok) {
      failureReason = built.reason;
      return;
    }

    const serialized = JSON.stringify(built.snapshot);
    const result = tx
      .insert(estimateContract)
      .values({
        id,
        userId,
        estimateId,
        revisionId: basis.revision.revision.id,
        revisionNumber: basis.revision.revision.number,
        number,
        documentDate,
        status: "issued",
        contentHash: hashContractSnapshot(serialized),
        snapshot: serialized,
      })
      .onConflictDoNothing()
      .run();

    inserted = result.changes > 0;
  });

  if (failureReason) {
    return { ok: false, reason: "missing_party" };
  }

  if (!inserted) {
    const raced = await getContractForRevision(
      estimateId,
      basis.revision.revision.id,
    );

    if (raced) return { ok: true, contract: raced, created: false };

    return { ok: false, reason: "missing_revision" };
  }

  const created = await getContractForUser(userId, estimateId, id);

  if (!created) return { ok: false, reason: "not_found" };

  // A contract is meant to be signed from the public page, so the estimate
  // gets its stable signed link here if the owner has not issued one yet.
  if (!(await getActiveShareLink(estimateId))) {
    await issueShareLink(userId, estimateId);
  }

  return { ok: true, contract: created, created: true };
}

/**
 * Verify one active code for this contract and email, then consume it. The
 * latest challenge wins; an older code stops working when a new one is issued.
 */
async function verifyContractCode(
  contractId: string,
  email: string,
  code: string,
  now: Date,
): Promise<"ok" | "invalid" | "expired"> {
  const [challenge] = await db
    .select()
    .from(contractSignatureCode)
    .where(
      and(
        eq(contractSignatureCode.contractId, contractId),
        eq(contractSignatureCode.email, email),
        isNull(contractSignatureCode.consumedAt),
      ),
    )
    .orderBy(desc(contractSignatureCode.createdAt))
    .limit(1);

  if (!challenge) return "invalid";
  if (challenge.attempts >= CONTRACT_CODE_MAX_ATTEMPTS) return "invalid";
  if (challenge.expiresAt.getTime() <= now.getTime()) return "expired";

  if (!contractCodeMatches(contractId, code, challenge.codeHash)) {
    await db
      .update(contractSignatureCode)
      .set({ attempts: challenge.attempts + 1 })
      .where(eq(contractSignatureCode.id, challenge.id))
      .run();

    return "invalid";
  }

  const consumed = await db
    .update(contractSignatureCode)
    .set({ consumedAt: now })
    .where(
      and(
        eq(contractSignatureCode.id, challenge.id),
        isNull(contractSignatureCode.consumedAt),
      ),
    )
    .run();

  return consumed.changes === 1 ? "ok" : "invalid";
}

/**
 * Sign one contract. A signed contract is returned as-is, so a repeat request
 * is idempotent and cannot rewrite the first signature. A terminated contract
 * is never signable again.
 */
export async function signContract(
  input: SignContractInput,
): Promise<ContractSignResult> {
  const row = await getContractForUser(
    input.userId,
    input.estimateId,
    input.contractId,
  );

  if (!row) return { ok: false, reason: "not_found" };

  const status = readContractStatus(row.status);

  if (status === "signed") return { ok: true, contract: row, created: false };
  if (status === "terminated") return { ok: false, reason: "terminated" };

  if (!canSignContract(row.status)) return { ok: false, reason: "not_found" };

  if (input.method === "otp") {
    if (!input.email) return { ok: false, reason: "missing_email" };
    if (!input.code || !contractCodeFormat(input.code)) {
      return { ok: false, reason: "code_invalid" };
    }

    const now = input.now ?? new Date();
    const verified = await verifyContractCode(
      row.id,
      input.email.trim().toLowerCase(),
      input.code,
      now,
    );

    if (verified === "expired") return { ok: false, reason: "code_expired" };
    if (verified !== "ok") return { ok: false, reason: "code_invalid" };
  }

  const now = input.now ?? new Date();
  const signatureHash = hashContractSignature({
    documentHash: row.contentHash,
    method: input.method,
    name: input.name,
    phone: input.phone,
    email: input.email,
    signedAt: now.toISOString(),
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });
  const updated = await db
    .update(estimateContract)
    .set({
      status: "signed",
      signerName: input.name,
      signerPhone: input.phone,
      signerEmail: input.email,
      signatureMethod: input.method,
      signedAt: now,
      signatureIp: input.ipAddress,
      signatureUserAgent: input.userAgent,
      consentText: input.consentText,
      consentVersion: input.consentVersion,
      signatureHash,
      updatedAt: now,
    })
    .where(
      and(
        eq(estimateContract.id, row.id),
        eq(estimateContract.estimateId, input.estimateId),
        eq(estimateContract.userId, input.userId),
        eq(estimateContract.status, "issued"),
      ),
    )
    .run();

  if (updated.changes === 0) {
    const current = await getContractForUser(
      input.userId,
      input.estimateId,
      input.contractId,
    );

    if (!current) return { ok: false, reason: "not_found" };
    if (readContractStatus(current.status) === "signed") {
      return { ok: true, contract: current, created: false };
    }

    return { ok: false, reason: "terminated" };
  }

  const signed = await getContractForUser(
    input.userId,
    input.estimateId,
    input.contractId,
  );

  if (!signed) return { ok: false, reason: "not_found" };

  return { ok: true, contract: signed, created: true };
}

/**
 * Issue one one-time code by email. Only the HMAC is stored. When the mailer
 * is not configured the caller learns it honestly: there is no fake delivery
 * and no silent "sent" state, so the customer can choose the click method.
 */
export async function requestContractSignatureCode(
  input: RequestContractCodeInput,
  options: { now?: Date; deliver?: ContractCodeDelivery } = {},
): Promise<ContractCodeResult> {
  const row = await getContractForUser(
    input.userId,
    input.estimateId,
    input.contractId,
  );

  if (!row) return { ok: false, reason: "not_found" };

  const status = readContractStatus(row.status);

  if (status === "signed") return { ok: false, reason: "already_signed" };
  if (status === "terminated") return { ok: false, reason: "terminated" };
  if (!contractEmailValid(input.email)) {
    return { ok: false, reason: "invalid_email" };
  }

  const email = input.email.trim().toLowerCase();
  const now = options.now ?? new Date();
  const expiresAt = new Date(now.getTime() + CONTRACT_CODE_TTL_MS);
  const code = createContractCode();
  const id = randomUUID();

  await db.transaction((tx) => {
    // A new code invalidates the previous one: only the latest email works.
    tx.update(contractSignatureCode)
      .set({ consumedAt: now })
      .where(
        and(
          eq(contractSignatureCode.contractId, row.id),
          isNull(contractSignatureCode.consumedAt),
        ),
      )
      .run();
    tx.insert(contractSignatureCode)
      .values({
        id,
        contractId: row.id,
        userId: input.userId,
        email,
        codeHash: hashContractCode(row.id, code),
        expiresAt,
        attempts: 0,
        createdAt: now,
      })
      .run();
  });

  const deliver = options.deliver ?? defaultDeliverCode;
  const snapshot = parseContractSnapshot(row.snapshot);

  try {
    await deliver({
      email,
      code,
      contractNumber: row.number,
      amountLabel: formatRub(snapshot?.amountMinor ?? 0),
      expiresAt,
      expiresAtLabel: expiresLabel(expiresAt),
    });
  } catch (error) {
    await db
      .delete(contractSignatureCode)
      .where(eq(contractSignatureCode.id, id))
      .run();

    return {
      ok: false,
      reason:
        error instanceof Error && error.name === "ContractCodeEmailUnavailable"
          ? "email_unavailable"
          : "email_failed",
    };
  }

  return { ok: true, expiresAt };
}

/**
 * Terminate or withdraw a contract. The status and its reason are added beside
 * the signature, never over it; a repeated termination is idempotent.
 */
export async function terminateContract(input: {
  userId: string;
  estimateId: string;
  contractId: string;
  reason: string;
  now?: Date;
}): Promise<ContractTerminateResult> {
  const row = await getContractForUser(
    input.userId,
    input.estimateId,
    input.contractId,
  );

  if (!row) return { ok: false, reason: "not_found" };

  if (readContractStatus(row.status) === "terminated") {
    return { ok: true, contract: row, created: false };
  }

  const now = input.now ?? new Date();

  await db
    .update(estimateContract)
    .set({
      status: "terminated",
      terminatedAt: now,
      terminationReason: input.reason,
      updatedAt: now,
    })
    .where(
      and(
        eq(estimateContract.id, row.id),
        eq(estimateContract.estimateId, input.estimateId),
        eq(estimateContract.userId, input.userId),
      ),
    )
    .run();

  const terminated = await getContractForUser(
    input.userId,
    input.estimateId,
    input.contractId,
  );

  return terminated
    ? { ok: true, contract: terminated, created: true }
    : { ok: false, reason: "not_found" };
}
