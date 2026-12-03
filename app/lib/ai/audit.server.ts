import { createHash, randomBytes } from "node:crypto";

import { and, count, eq, gte, isNull, lt } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import {
  ESTIMATE_AUDIT_RETENTION_DAYS,
  estimateAudit,
} from "../db/audit-schema";
import { aiCall } from "../db/ai-schema";
import { getEstimateForUser } from "../estimates/estimates.server";
import { lineTotalMinor } from "../estimates/totals";
import { findRegion, type Region } from "../price-index/regions";
import { getRegionIndex } from "../price-index/index.server";
import { listPriceItems } from "../price-list/price-items.server";
import { aiConfig, aiCostMicros } from "./config.server";
import {
  buildAuditReport,
  mergeProviderAudit,
  auditDocumentForProvider,
  parseAuditText,
  type AuditInput,
  type AuditRegionGroup,
  type AuditReport,
} from "./audit";
import { monthStart, recordAiCall, redactPersonalData } from "./ai.server";
import {
  type AiAuditDocument,
  type AiPriceItem,
  type AiProvider,
} from "./provider";
import { aiProviderFromEnv } from "./provider.server";

const DAY_MS = 24 * 60 * 60 * 1_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,64}$/;

export type EstimateAuditRecord = typeof estimateAudit.$inferSelect;

export type CreatedAudit = {
  id: string;
  /** Returned once; only its hash is stored. */
  token: string;
};

export type AiAuditQuota = {
  limit: number;
  used: number;
  remaining: number;
};

export type AiAuditRun =
  | {
      ok: true;
      report: AuditReport;
      quota: AiAuditQuota;
      cached: boolean;
    }
  | {
      ok: false;
      reason: "not_found" | "paywall" | "quota" | "provider";
      message: string;
      quota: AiAuditQuota;
    };

export type AiAuditDeps = {
  provider?: AiProvider;
  now?: Date;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function tokenFrom(): string {
  return randomBytes(24).toString("base64url");
}

function quotaFrom(limit: number, used: number): AiAuditQuota {
  return { limit, used, remaining: Math.max(0, limit - used) };
}

/** The paid full report's month counter. A free summary never reaches here. */
export async function getAiAuditQuota(
  userId: string,
  now: Date = new Date(),
): Promise<AiAuditQuota> {
  const entitlements = await getEntitlements(userId, now);
  const [row] = await db
    .select({ value: count() })
    .from(aiCall)
    .where(
      and(
        eq(aiCall.userId, userId),
        eq(aiCall.kind, "audit"),
        eq(aiCall.status, "ok"),
        eq(aiCall.charged, true),
        gte(aiCall.createdAt, monthStart(now)),
      ),
    );

  return quotaFrom(entitlements.limits.aiAuditsPerMonth, row?.value ?? 0);
}

function catalogueForProvider(
  rows: Awaited<ReturnType<typeof listPriceItems>>,
): AiPriceItem[] {
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind === "material" ? "material" : "work",
    name: row.name,
    unit: row.unit,
    priceMinor: row.priceMinor,
    costMinor: row.costMinor,
    category: row.category,
    favorite: row.favorite,
  }));
}

async function regionGroups(code: string | null): Promise<{
  region: Region | null;
  groups: AuditRegionGroup[];
}> {
  const region = findRegion(code);

  if (!region) return { region: null, groups: [] };

  const index = await getRegionIndex(region.code);

  if (!index) return { region, groups: [] };

  return {
    region,
    groups: index.groups.flatMap((group) =>
      group.published
        ? [
            {
              categorySlug: group.categorySlug,
              unit: group.unit,
              medianMinor: group.medianMinor,
              p25Minor: group.p25Minor,
              p75Minor: group.p75Minor,
            },
          ]
        : [],
    ),
  };
}

/**
 * Store one audit and its deterministic report. The uploaded bytes are gone
 * after parsing: only the normalized lines, the region and the report remain.
 * The caller gets the token, while the database gets its hash.
 */
export async function createEstimateAudit(params: {
  userId: string | null;
  input: AuditInput;
  regionCode?: string | null;
  now?: Date;
}): Promise<CreatedAudit> {
  const now = params.now ?? new Date();
  const priceItems = params.userId
    ? catalogueForProvider(await listPriceItems(params.userId))
    : [];
  const { region, groups } = await regionGroups(params.regionCode ?? null);
  const report = buildAuditReport({
    input: params.input,
    priceItems,
    region,
    regionGroups: groups,
  });
  const id = randomBytes(16).toString("base64url");
  const token = tokenFrom();
  const cutoff = new Date(
    now.getTime() - ESTIMATE_AUDIT_RETENTION_DAYS * DAY_MS,
  );

  // User documents are kept for the documented retention, not forever. A
  // create is a natural, low-cost place to sweep the old rows; the ticket has
  // no separate scheduler for this table.
  await db
    .delete(estimateAudit)
    .where(lt(estimateAudit.createdAt, cutoff))
    .run();

  await db
    .insert(estimateAudit)
    .values({
      id,
      tokenHash: hashToken(token),
      userId: params.userId,
      source: params.input.source,
      fileName: params.input.fileName,
      title: params.input.title,
      region: region?.code ?? null,
      inputJson: JSON.stringify(params.input),
      reportJson: JSON.stringify(report),
    })
    .run();

  return { id, token };
}

/** A token that is expired, unknown or malformed is the same missing row. */
export async function getEstimateAuditByToken(
  token: string,
  now: Date = new Date(),
): Promise<EstimateAuditRecord | null> {
  if (!TOKEN_PATTERN.test(token)) return null;

  const [row] = await db
    .select()
    .from(estimateAudit)
    .where(eq(estimateAudit.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) return null;

  const cutoff = now.getTime() - ESTIMATE_AUDIT_RETENTION_DAYS * DAY_MS;

  if (row.createdAt.getTime() < cutoff) return null;

  return row;
}

export function readAuditInput(row: EstimateAuditRecord): AuditInput | null {
  try {
    const parsed = JSON.parse(row.inputJson) as AuditInput;

    if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function parseStoredReport(value: string | null): AuditReport | null {
  if (value === null) return null;

  try {
    const parsed = JSON.parse(value) as AuditReport;

    if (
      !parsed ||
      !Array.isArray(parsed.facts) ||
      !Array.isArray(parsed.assumptions) ||
      !Array.isArray(parsed.questions)
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

/** The free snapshot, unchanged after a paid full report is generated. */
export function readAuditSummaryReport(
  row: EstimateAuditRecord,
): AuditReport | null {
  return parseStoredReport(row.reportJson);
}

/** The full report when it exists, otherwise the deterministic snapshot. */
export function readAuditReport(row: EstimateAuditRecord): AuditReport | null {
  return parseStoredReport(row.fullJson ?? row.reportJson);
}

/** Bind an anonymous audit to the account that just signed up or signed in. */
export async function claimEstimateAudit(
  token: string,
  userId: string,
): Promise<boolean> {
  if (!TOKEN_PATTERN.test(token)) return false;

  const result = await db
    .update(estimateAudit)
    .set({ userId, updatedAt: new Date() })
    .where(
      and(
        eq(estimateAudit.tokenHash, hashToken(token)),
        isNull(estimateAudit.userId),
      ),
    )
    .run();

  return result.changes > 0;
}

/**
 * Turn one of the owner's saved estimates into the same snapshot an upload
 * produces. Hidden lines and lines outside the active variant are not part of
 * the customer's document, so they are left out of the audit.
 */
export async function buildAuditInputFromEstimate(
  userId: string,
  estimateId: string,
): Promise<AuditInput | null> {
  const detail = await getEstimateForUser(userId, estimateId);

  if (!detail) return null;

  const lines = detail.sections
    .flatMap((section) =>
      section.items
        .filter((item) => item.clientVisible && item.includedInVariant)
        .map((item) => ({
          section: section.title,
          item,
        })),
    )
    .map(({ section, item }, index) => ({
      rowNumber: index + 1,
      name: item.name,
      unit: item.unit,
      quantityMilli: item.quantityMilli,
      unitPriceMinor: item.unitPriceMinor,
      lineTotalMinor: lineTotalMinor(item.quantityMilli, item.unitPriceMinor),
      section,
      priceItemId: item.materialPriceItemId ?? item.priceItemId,
    }));

  if (lines.length === 0) return null;

  return {
    title: detail.title,
    source: "own",
    fileName: "",
    lines,
    declaredTotalMinor: lines.reduce(
      (total, line) => total + (line.lineTotalMinor ?? 0),
      0,
    ),
  };
}

function shortError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown provider error";

  return error.message.replace(/\s+/g, " ").slice(0, 300);
}

function providerDocument(
  input: AuditInput,
  report: AuditReport,
  priceItems: readonly AiPriceItem[],
): AiAuditDocument {
  const document = auditDocumentForProvider(input, report, priceItems);

  return {
    ...document,
    lines: document.lines.map((line) => ({
      ...line,
      name: redactPersonalData(line.name),
      section: redactPersonalData(line.section),
      catalogueName: line.catalogueName
        ? redactPersonalData(line.catalogueName)
        : null,
    })),
  };
}

/**
 * Generate the paid full report once and cache it on the row. The entitlement
 * and the monthly counter are checked here, not only in the route, so a second
 * caller cannot spend another user's quota. A repeated open returns the stored
 * report without a model call or a second charge.
 */
export async function runAiAudit(
  userId: string,
  token: string,
  deps: AiAuditDeps = {},
): Promise<AiAuditRun> {
  const now = deps.now ?? new Date();
  const row = await getEstimateAuditByToken(token, now);
  const quota = await getAiAuditQuota(userId, now);

  if (!row || (row.userId !== null && row.userId !== userId)) {
    return {
      ok: false,
      reason: "not_found",
      message: "Проверка не найдена или уже привязана к другому аккаунту.",
      quota,
    };
  }

  const input = readAuditInput(row);
  const report = readAuditReport(row);

  if (!input || !report) {
    return {
      ok: false,
      reason: "not_found",
      message: "Данные проверки повреждены. Загрузите смету ещё раз.",
      quota,
    };
  }

  const entitlements = await getEntitlements(userId, now);

  if (!entitlements.features.aiAuditReport) {
    return {
      ok: false,
      reason: "paywall",
      message: "Полный отчёт доступен на платных тарифах.",
      quota,
    };
  }

  if (row.fullJson !== null) {
    return { ok: true, report, quota, cached: true };
  }

  if (quota.remaining <= 0) {
    return {
      ok: false,
      reason: "quota",
      message:
        "Лимит полных проверок на этот месяц исчерпан. Бесплатная сводка остаётся доступной.",
      quota,
    };
  }

  if (row.userId === null) {
    const claimed = await claimEstimateAudit(token, userId);

    if (!claimed) {
      return {
        ok: false,
        reason: "not_found",
        message: "Проверка уже привязана к другому аккаунту.",
        quota,
      };
    }
  }

  const priceItems = catalogueForProvider(await listPriceItems(userId));
  const { region, groups } = await regionGroups(row.region);
  // The summary was a snapshot taken before sign-up. The full report is the
  // moment to apply the account's current catalogue and region, so a visitor
  // who registers after the free summary still gets price comparisons.
  const baseReport = buildAuditReport({
    input,
    priceItems,
    region,
    regionGroups: groups,
  });
  const provider = deps.provider ?? aiProviderFromEnv();
  const document = providerDocument(input, baseReport, priceItems);
  const started = Date.now();

  try {
    const response = await provider.auditEstimate({ audit: document });

    if (!("usage" in response)) {
      throw new Error(response.reason);
    }

    const merged = mergeProviderAudit(
      baseReport,
      response,
      new Set(input.lines.map((line) => line.rowNumber)),
    );
    const costMicros = aiCostMicros(response.usage, aiConfig());

    await recordAiCall({
      userId,
      kind: "audit",
      provider: provider.id,
      model: provider.model,
      status: "ok",
      charged: true,
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      costMicros,
      durationMs: Date.now() - started,
    });

    await db
      .update(estimateAudit)
      .set({
        fullJson: JSON.stringify(merged),
        fullAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(estimateAudit.id, row.id))
      .run();

    return {
      ok: true,
      report: merged,
      quota: await getAiAuditQuota(userId, now),
      cached: false,
    };
  } catch (error) {
    await recordAiCall({
      userId,
      kind: "audit",
      provider: provider.id,
      model: provider.model,
      status: "error",
      charged: false,
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      durationMs: Date.now() - started,
      error: shortError(error),
    });

    return {
      ok: false,
      reason: "provider",
      message:
        "Не удалось собрать полный отчёт. Бесплатная сводка сохранена — попробуйте ещё раз через минуту.",
      quota: await getAiAuditQuota(userId, now),
    };
  }
}

/** Text input is exposed through the server module so routes stay thin. */
export { parseAuditText };
export { summarizeAuditReport } from "./audit";

/** Housekeeping seam for a scheduler or a one-off maintenance command. */
export async function pruneEstimateAudits(
  now: Date = new Date(),
  retentionDays: number = ESTIMATE_AUDIT_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  const result = await db
    .delete(estimateAudit)
    .where(lt(estimateAudit.createdAt, cutoff))
    .run();

  return result.changes;
}
