import { randomUUID } from "node:crypto";

import { and, count, eq, gte, isNull, lt } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { AI_CALL_RETENTION_DAYS, aiCall } from "../db/ai-schema";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { priceItem } from "../db/price-list-schema";
import {
  assertEstimateCreationAllowedInTransaction,
  EstimateLimitError,
  type EstimateAccess,
} from "../estimates/estimate-access.server";
import {
  normalizePriceItemName,
  type PriceItemKind,
} from "../price-list/price-items";
import { listPriceItems } from "../price-list/price-items.server";
import { creatorForWorkspace } from "../team/team.server";
import { aiConfig, aiCostMicros } from "./config.server";
import {
  mapDraftResponse,
  type AiDraftResult,
  type AiPriceItem,
  type AiProvider,
} from "./provider";
import { aiProviderFromEnv } from "./provider.server";

/** The plan limit and the charged drafts of the current month. */
export type AiQuota = {
  limit: number;
  used: number;
  remaining: number;
};

export type AiDraftRun =
  | {
      ok: true;
      draft: AiDraftResult;
      quota: AiQuota;
      description: string;
      answers: string;
    }
  | {
      ok: false;
      reason: "invalid" | "quota" | "provider";
      message: string;
      quota: AiQuota;
      description: string;
      answers: string;
    };

export type AiDraftDeps = {
  provider?: AiProvider;
  now?: Date;
};

export type AiDraftSaveLine = {
  priceItemId: string | null;
  kind: "work" | "material";
  name: string;
  unit: string;
  quantityMilli: number;
  /** User-edited price for a new position; ignored for a catalogue line. */
  unitPriceMinor: number;
  section: string;
};

export type AiDraftSaveInput = {
  title: string;
  lines: readonly AiDraftSaveLine[];
};

export type AiDraftSaveResult =
  | { ok: true; estimateId: string }
  | { ok: false; reason: "empty" | "limit"; access?: EstimateAccess };

const DAY_MS = 24 * 60 * 60 * 1_000;

class EmptyAiDraftError extends Error {
  constructor() {
    super("AI draft has no resolvable lines.");
    this.name = "EmptyAiDraftError";
  }
}
const MAX_SAVED_LINES = 100;
const MAX_TITLE = 200;
const MAX_SECTION = 200;
const MAX_NAME = 500;
const MAX_UNIT = 50;

/** UTC month start: the quota period is the calendar month, not 30 days. */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function quotaFrom(limit: number, used: number): AiQuota {
  return { limit, used, remaining: Math.max(0, limit - used) };
}

/** Charge only completed drafts; clarification passes are free. */
export async function getAiQuota(
  userId: string,
  now: Date = new Date(),
): Promise<AiQuota> {
  const entitlements = await getEntitlements(userId, now);
  const [row] = await db
    .select({ value: count() })
    .from(aiCall)
    .where(
      and(
        eq(aiCall.userId, userId),
        eq(aiCall.kind, "draft"),
        eq(aiCall.status, "ok"),
        eq(aiCall.charged, true),
        gte(aiCall.createdAt, monthStart(now)),
      ),
    );

  return quotaFrom(entitlements.limits.aiDraftsPerMonth, row?.value ?? 0);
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

/**
 * Remove the obvious contacts before a description leaves the server. The
 * model only needs the object and the work; the route keeps the original text
 * for the form and returns it on failure.
 */
export function redactPersonalData(value: string): string {
  return value
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, "[email]")
    .replace(
      /(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/gu,
      "[телефон]",
    );
}

function shortError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown provider error";

  return error.message.replace(/\s+/gu, " ").slice(0, 300);
}

export async function recordAiCall(values: {
  userId: string;
  /** draft | audit | floor_plan | estimate_import | sales_followup. */
  kind?:
    | "draft"
    | "audit"
    | "floor_plan"
    | "estimate_import"
    | "sales_followup";
  provider: string;
  model: string;
  status: "ok" | "error";
  charged: boolean;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  durationMs: number;
  error?: string | null;
}): Promise<void> {
  await db
    .insert(aiCall)
    .values({
      id: randomUUID(),
      userId: values.userId,
      kind: values.kind ?? "draft",
      provider: values.provider,
      model: values.model,
      status: values.status,
      charged: values.charged,
      inputTokens: values.inputTokens,
      outputTokens: values.outputTokens,
      costMicros: values.costMicros,
      durationMs: values.durationMs,
      error: values.error ?? null,
    })
    .run();
}

/**
 * Ask the provider for a draft. The description and answers are returned to
 * the route even on failure so the form keeps the user's text; they are not
 * written to the database before the user saves the estimate.
 */
export async function runAiDraft(
  userId: string,
  input: {
    description: string;
    answers: string;
    /**
     * A one-shot channel such as Telegram cannot come back for answers, so its
     * draft is final even when the provider still lists questions. A normal
     * web pass leaves this false: the user answers first.
     */
    final?: boolean;
  },
  deps: AiDraftDeps = {},
): Promise<AiDraftRun> {
  const description = input.description.trim();
  const answers = input.answers.trim();
  const now = deps.now ?? new Date();
  const quota = await getAiQuota(userId, now);

  if (description.length < 5) {
    return {
      ok: false,
      reason: "invalid",
      message: "Опишите объект хотя бы одним предложением.",
      quota,
      description,
      answers,
    };
  }

  if (quota.remaining <= 0) {
    return {
      ok: false,
      reason: "quota",
      message:
        "Лимит ИИ-черновиков на этот месяц исчерпан. Смету можно собрать вручную в редакторе.",
      quota,
      description,
      answers,
    };
  }

  const provider = deps.provider ?? aiProviderFromEnv();
  const priceItems = catalogueForProvider(await listPriceItems(userId));
  const started = Date.now();

  try {
    const response = await provider.draftEstimate({
      description: redactPersonalData(description),
      answers: redactPersonalData(answers),
      priceItems,
    });
    const draft = mapDraftResponse(response, priceItems);
    const charged =
      draft.lines.length > 0 &&
      (input.final === true ||
        answers.length > 0 ||
        draft.questions.length === 0);
    const config = aiConfig();
    const costMicros = aiCostMicros(response.usage, config);

    await recordAiCall({
      userId,
      provider: provider.id,
      model: provider.model,
      status: "ok",
      charged,
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      costMicros,
      durationMs: Date.now() - started,
    });

    if (draft.lines.length === 0 && draft.questions.length === 0) {
      return {
        ok: false,
        reason: "provider",
        message:
          "Не удалось выделить позиции из описания. Ваш текст сохранён — уточните детали и попробуйте ещё раз.",
        quota: await getAiQuota(userId, now),
        description,
        answers,
      };
    }

    return {
      ok: true,
      draft,
      quota: await getAiQuota(userId, now),
      description,
      answers,
    };
  } catch (error) {
    await recordAiCall({
      userId,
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
        "Не удалось получить черновик. Ваш текст сохранён — попробуйте ещё раз через минуту.",
      quota: await getAiQuota(userId, now),
      description,
      answers,
    };
  }
}

function cleanText(value: string, max: number): string {
  return value.replace(/\s+/gu, " ").trim().slice(0, max);
}

/**
 * Save the accepted preview as a normal draft estimate. Matched lines take
 * their name, unit and price from the catalogue again; a proposed line gets a
 * new price item with the price the user typed (or zero, never a guess).
 *
 * The estimate is created with the default `draft` status and no send timestamp,
 * so nothing can reach the customer without a separate explicit send.
 */
export async function saveAiDraft(
  userId: string,
  input: AiDraftSaveInput,
): Promise<AiDraftSaveResult> {
  const lines = input.lines
    .map((line) => ({
      ...line,
      name: cleanText(line.name, MAX_NAME),
      unit: cleanText(line.unit, MAX_UNIT),
      section: cleanText(line.section, MAX_SECTION),
      quantityMilli: Math.max(0, Math.trunc(line.quantityMilli)),
      unitPriceMinor: Math.max(0, Math.trunc(line.unitPriceMinor)),
    }))
    .filter(
      (line) =>
        line.name.length > 0 &&
        line.unit.length > 0 &&
        Number.isSafeInteger(line.quantityMilli) &&
        Number.isSafeInteger(line.unitPriceMinor),
    )
    .slice(0, MAX_SAVED_LINES);

  if (lines.length === 0) return { ok: false, reason: "empty" };

  const entitlements = await getEntitlements(userId);
  const estimateId = randomUUID();
  const title = cleanText(input.title, MAX_TITLE) || "Смета из описания";

  try {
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
          title,
          aiGenerated: true,
          createdByUserId: creatorForWorkspace(userId),
        })
        .run();

      const sections = new Map<string, { id: string; position: number }>();
      const positions = new Map<string, number>();
      let insertedLines = 0;

      for (const line of lines) {
        let resolved: {
          id: string;
          kind: PriceItemKind;
          name: string;
          unit: string;
          priceMinor: number;
          costMinor: number;
        } | null = null;

        if (line.priceItemId !== null) {
          const [row] = tx
            .select()
            .from(priceItem)
            .where(
              and(
                eq(priceItem.id, line.priceItemId),
                eq(priceItem.userId, userId),
                isNull(priceItem.archivedAt),
              ),
            )
            .limit(1)
            .all();

          if (row) {
            resolved = {
              id: row.id,
              kind: row.kind === "material" ? "material" : "work",
              name: row.name,
              unit: row.unit,
              priceMinor: row.priceMinor,
              costMinor: row.costMinor,
            };
          }
        } else {
          const kind: PriceItemKind =
            line.kind === "material" ? "material" : "work";
          const normalizedName = normalizePriceItemName(line.name);
          const [existing] = tx
            .select()
            .from(priceItem)
            .where(
              and(
                eq(priceItem.userId, userId),
                eq(priceItem.kind, kind),
                eq(priceItem.normalizedName, normalizedName),
                eq(priceItem.unit, line.unit),
              ),
            )
            .limit(1)
            .all();

          if (existing) {
            resolved = {
              id: existing.id,
              kind,
              name: existing.name,
              unit: existing.unit,
              priceMinor: existing.priceMinor,
              costMinor: existing.costMinor,
            };
          } else {
            const id = randomUUID();

            tx.insert(priceItem)
              .values({
                id,
                userId,
                kind,
                name: line.name,
                normalizedName,
                unit: line.unit,
                priceMinor: line.unitPriceMinor,
                costMinor: 0,
                category: line.section === "Новые позиции" ? "" : line.section,
              })
              .run();
            resolved = {
              id,
              kind,
              name: line.name,
              unit: line.unit,
              priceMinor: line.unitPriceMinor,
              costMinor: 0,
            };
          }
        }

        if (!resolved) continue;

        const sectionTitle = line.section || "Работы";
        let section = sections.get(sectionTitle);

        if (!section) {
          section = { id: randomUUID(), position: sections.size };

          tx.insert(estimateSection)
            .values({
              id: section.id,
              estimateId,
              title: sectionTitle,
              position: section.position,
            })
            .run();
          sections.set(sectionTitle, section);
        }

        const position = positions.get(section.id) ?? 0;

        tx.insert(estimateItem)
          .values({
            id: randomUUID(),
            sectionId: section.id,
            name: resolved.name,
            unit: resolved.unit,
            quantityMilli: line.quantityMilli,
            unitPriceMinor: resolved.priceMinor,
            priceItemId: resolved.id,
            kind: resolved.kind,
            materialPriceItemId:
              resolved.kind === "material" ? resolved.id : null,
            costPriceMinor: resolved.costMinor,
            clientVisible: true,
            position,
          })
          .run();
        positions.set(section.id, position + 1);
        insertedLines += 1;
      }

      if (insertedLines === 0) throw new EmptyAiDraftError();
    });
  } catch (error) {
    if (error instanceof EstimateLimitError) {
      return { ok: false, reason: "limit", access: error.access };
    }

    if (error instanceof EmptyAiDraftError) {
      return { ok: false, reason: "empty" };
    }

    throw error;
  }

  return { ok: true, estimateId };
}

/**
 * Delete call metadata older than the documented retention. Exposed as a pure
 * housekeeping seam for the scheduler; the ticket keeps the description out of
 * the database altogether, so there is no text to purge.
 */
export async function pruneAiCalls(
  now: Date = new Date(),
  retentionDays: number = AI_CALL_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  const result = await db
    .delete(aiCall)
    .where(lt(aiCall.createdAt, cutoff))
    .run();

  return result.changes;
}
