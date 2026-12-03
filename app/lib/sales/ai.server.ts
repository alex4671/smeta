import { and, count, eq, gte } from "drizzle-orm";

import { aiConfig, aiCostMicros } from "../ai/config.server";
import { monthStart, recordAiCall } from "../ai/ai.server";
import { aiProviderFromEnv } from "../ai/provider.server";
import type { AiProvider, AiSalesFollowUpInput } from "../ai/provider";
import { getEntitlements } from "../billing/entitlement.server";
import { aiCall } from "../db/ai-schema";
import { db } from "../db/db.server";
import {
  buildFollowUpMessage,
  cleanFollowUpMessage,
  FOLLOW_UP_MESSAGE_MAX,
  removeFollowUpLinks,
} from "./follow-up";
import { getFollowUpContext, type SalesFollowUpItem } from "./follow-up.server";

/**
 * The optional AI pass over one follow-up.
 *
 * The deterministic message is always available. This module is called only
 * when the owner asks for a different wording; it checks the same monthly AI
 * budget, asks the shared provider seam, sanitises the answer and appends the
 * real share link on the server. A provider outage returns the template, so
 * the owner is never blocked from sending a correct message.
 */

const DAY_MS = 24 * 60 * 60 * 1_000;

export type FollowUpAiQuota = {
  limit: number;
  used: number;
  remaining: number;
};

export type RunFollowUpAiResult =
  | {
      ok: true;
      message: string;
      quota: FollowUpAiQuota;
      estimateId: string;
    }
  | {
      ok: false;
      reason: "not_found" | "not_eligible" | "quota" | "provider";
      message: string;
      quota: FollowUpAiQuota;
      estimateId: string;
      /** The deterministic wording, safe to send when the model failed. */
      fallback: string;
    };

function quotaFrom(limit: number, used: number): FollowUpAiQuota {
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export async function getFollowUpAiQuota(
  userId: string,
  now: Date = new Date(),
): Promise<FollowUpAiQuota> {
  const entitlements = await getEntitlements(userId, now);
  const [row] = await db
    .select({ value: count() })
    .from(aiCall)
    .where(
      and(
        eq(aiCall.userId, userId),
        eq(aiCall.kind, "sales_followup"),
        eq(aiCall.status, "ok"),
        eq(aiCall.charged, true),
        gte(aiCall.createdAt, monthStart(now)),
      ),
    );

  return quotaFrom(entitlements.limits.aiFollowUpsPerMonth, row?.value ?? 0);
}

function withShareLink(message: string, link: string | null): string {
  if (!link) return message.slice(0, FOLLOW_UP_MESSAGE_MAX);

  const suffix = "\n\n" + link;
  const room = Math.max(0, FOLLOW_UP_MESSAGE_MAX - suffix.length);

  return message.slice(0, room).trimEnd() + suffix;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

function factsFor(item: SalesFollowUpItem, now: Date): AiSalesFollowUpInput {
  const days = Math.floor(
    (now.getTime() - item.lastViewedAt.getTime()) / DAY_MS,
  );

  return {
    contractorName: item.contractorName,
    clientName: item.clientName,
    estimateTitle: item.title,
    objectName: item.objectName,
    amountLabel: item.amountLabel,
    daysSinceView: Number.isFinite(days) ? Math.max(0, days) : null,
  };
}

export async function runFollowUpAi(
  userId: string,
  estimateId: string,
  deps: { provider?: AiProvider; now?: Date } = {},
): Promise<RunFollowUpAiResult> {
  const now = deps.now ?? new Date();
  const context = await getFollowUpContext(userId, estimateId, now);
  const quota = await getFollowUpAiQuota(userId, now);

  if (!context) {
    return {
      ok: false,
      reason: "not_found",
      message: "Смета не найдена.",
      quota,
      estimateId,
      fallback: "",
    };
  }

  const fallback = context.item.message;

  if (!context.decision.eligible) {
    return {
      ok: false,
      reason: "not_eligible",
      message:
        "По этой смете напоминание сейчас не нужно: она согласована, оплачена, отклонена или лимит уже исчерпан.",
      quota,
      estimateId,
      fallback,
    };
  }

  if (quota.remaining <= 0) {
    return {
      ok: false,
      reason: "quota",
      message:
        "Лимит ИИ-подсказок на этот месяц исчерпан. Ниже готовый текст — его можно отправить как есть.",
      quota,
      estimateId,
      fallback,
    };
  }

  const provider = deps.provider ?? aiProviderFromEnv();
  const input = factsFor(context.item, now);
  const started = Date.now();

  try {
    const response = provider.draftSalesFollowUp
      ? await provider.draftSalesFollowUp(input)
      : {
          message: buildFollowUpMessage({
            clientName: context.item.clientName,
            estimateTitle: context.item.title,
            objectName: context.item.objectName,
            amountLabel: context.item.amountLabel,
            contractorName: context.item.contractorName,
            link: null,
          }),
          usage: { inputTokens: 0, outputTokens: 0 },
        };
    const cleaned = cleanFollowUpMessage(
      removeFollowUpLinks(response.message),
      FOLLOW_UP_MESSAGE_MAX,
    );
    const body =
      cleaned.length >= 20
        ? cleaned
        : buildFollowUpMessage({
            clientName: context.item.clientName,
            estimateTitle: context.item.title,
            objectName: context.item.objectName,
            amountLabel: context.item.amountLabel,
            contractorName: context.item.contractorName,
            link: null,
          });
    const config = aiConfig();

    await recordAiCall({
      userId,
      kind: "sales_followup",
      provider: provider.id,
      model: provider.model,
      status: "ok",
      charged: true,
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      costMicros: aiCostMicros(response.usage, config),
      durationMs: Date.now() - started,
    });

    return {
      ok: true,
      message: withShareLink(body, context.item.shareUrl),
      quota: await getFollowUpAiQuota(userId, now),
      estimateId,
    };
  } catch (error) {
    await recordAiCall({
      userId,
      kind: "sales_followup",
      provider: provider.id,
      model: provider.model,
      status: "error",
      charged: false,
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      durationMs: Date.now() - started,
      error: errorName(error),
    });

    return {
      ok: false,
      reason: "provider",
      message:
        "ИИ не ответил. Ниже готовый текст — его можно отправить как есть.",
      quota: await getFollowUpAiQuota(userId, now),
      estimateId,
      fallback,
    };
  }
}
