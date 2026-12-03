/**
 * The AI provider seam.
 *
 * Every model call goes through this interface. The current ticket implements
 * only `draftEstimate`; `parsePriceList` and `auditEstimate` are declared now so tickets 28
 * and 29 can add adapters without changing the route or the logging seam.
 *
 * A provider returns names, units and quantities, never prices. The mapping
 * below resolves every known line against the owner's catalogue and leaves an
 * unknown line without a price, so a model cannot invent money.
 */
import { z } from "zod";

export const AI_PROVIDER_IDS = ["local", "deepseek"] as const;

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export type AiPriceItem = {
  id: string;
  kind: "work" | "material";
  name: string;
  unit: string;
  priceMinor: number;
  costMinor: number;
  category: string;
  favorite: boolean;
};

export type AiDraftInput = {
  description: string;
  answers: string;
  priceItems: readonly AiPriceItem[];
};

export type AiRawDraftLine = {
  priceItemId: string | null;
  kind: "work" | "material" | "free";
  name: string;
  unit: string;
  quantityMilli: number;
  section: string;
};

export type AiDraftUsage = {
  inputTokens: number;
  outputTokens: number;
};

/** What a provider returns after validation, before catalogue mapping. */
export type AiDraftResponse = {
  title: string;
  questions: string[];
  lines: AiRawDraftLine[];
  usage: AiDraftUsage;
};

/** A line the preview can render: known lines carry catalogue prices only. */
export type AiDraftLine = {
  priceItemId: string | null;
  kind: "work" | "material";
  name: string;
  unit: string;
  quantityMilli: number;
  section: string;
  source: "price_list" | "proposed";
  /** Null for a proposed line: the user must set the price before saving. */
  priceMinor: number | null;
  costMinor: number;
};

export type AiDraftResult = {
  title: string;
  questions: string[];
  lines: AiDraftLine[];
  usage: AiDraftUsage;
};

export type AiUnsupportedResult = {
  supported: false;
  reason: string;
};

export type AiParsePriceListInput = {
  fileName: string;
  bytes: Uint8Array;
};

export type AiAuditEstimateInput = {
  estimateId: string;
};

/**
 * The one interface the route and the logger use. A future ticket may add
 * options (file kind, audit depth) without a second provider factory.
 */
export interface AiProvider {
  id: AiProviderId;
  model: string;
  draftEstimate(input: AiDraftInput): Promise<AiDraftResponse>;
  parsePriceList(input: AiParsePriceListInput): Promise<AiUnsupportedResult>;
  auditEstimate(input: AiAuditEstimateInput): Promise<AiUnsupportedResult>;
}

export const AI_TITLE_MAX = 200;
export const AI_SECTION_MAX = 200;
export const AI_NAME_MAX = 500;
export const AI_UNIT_MAX = 50;
export const AI_MAX_LINES = 100;
export const AI_MAX_QUESTIONS = 3;
export const AI_MAX_QUANTITY_MILLI = 1_000_000_000;

const lineSchema = z.object({
  priceItemId: z.string().trim().min(1).max(100).nullable().optional(),
  kind: z.enum(["work", "material", "free"]).default("work"),
  name: z.string().trim().min(1).max(AI_NAME_MAX),
  unit: z.string().trim().min(1).max(AI_UNIT_MAX),
  quantityMilli: z.coerce.number().int().min(0).max(AI_MAX_QUANTITY_MILLI),
  section: z.string().trim().max(AI_SECTION_MAX).default(""),
});

/**
 * The structured-output schema handed to the AI SDK. The provider returns
 * exactly this shape; `parseDraftContent` normalises defaults once more so a
 * hand-written fixture and a real model answer go through the same checks.
 */
export const draftObjectSchema = z.object({
  title: z.string().trim().max(AI_TITLE_MAX).default(""),
  questions: z
    .array(z.string().trim().min(1).max(500))
    .max(AI_MAX_QUESTIONS)
    .default([]),
  lines: z.array(lineSchema).max(AI_MAX_LINES).default([]),
});

/**
 * Validate the JSON a model returned. Unknown shapes fail here rather than
 * reaching the preview, where a hand-edited number would be indistinguishable
 * from a real position.
 */
export function parseDraftContent(value: unknown): {
  title: string;
  questions: string[];
  lines: AiRawDraftLine[];
} {
  const parsed = draftObjectSchema.parse(value);

  return {
    title: parsed.title,
    questions: parsed.questions,
    lines: parsed.lines.map((line) => ({
      priceItemId: line.priceItemId ?? null,
      kind: line.kind,
      name: line.name,
      unit: line.unit,
      quantityMilli: line.quantityMilli,
      section: line.section,
    })),
  };
}

/** Validate a complete provider answer, including its accounting. */
export function parseDraftResponse(value: unknown): AiDraftResponse {
  const content = parseDraftContent(value);
  const usage = z
    .object({
      inputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      outputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    })
    .parse((value as { usage?: unknown }).usage ?? {});

  return { ...content, usage };
}

/**
 * Resolve a raw answer against the owner's price list. Known lines copy the
 * catalogue's name, unit and price; a foreign id is dropped. A line without an
 * id stays a proposal, always with a null price.
 */
export function mapDraftResponse(
  response: AiDraftResponse,
  priceItems: readonly AiPriceItem[],
): AiDraftResult {
  const catalogue = new Map(priceItems.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const lines: AiDraftLine[] = [];

  for (const line of response.lines) {
    if (lines.length >= AI_MAX_LINES) break;

    if (line.priceItemId !== null) {
      const item = catalogue.get(line.priceItemId);

      if (!item || seen.has(item.id)) continue;

      seen.add(item.id);
      lines.push({
        priceItemId: item.id,
        kind: item.kind,
        name: item.name,
        unit: item.unit,
        quantityMilli: line.quantityMilli,
        section: line.section || item.category || "Работы",
        source: "price_list",
        priceMinor: item.priceMinor,
        costMinor: item.costMinor,
      });
      continue;
    }

    lines.push({
      priceItemId: null,
      kind: line.kind === "material" ? "material" : "work",
      name: line.name,
      unit: line.unit,
      quantityMilli: line.quantityMilli,
      section: line.section || "Новые позиции",
      source: "proposed",
      priceMinor: null,
      costMinor: 0,
    });
  }

  return {
    title: response.title || "Смета из описания",
    questions: response.questions.slice(0, AI_MAX_QUESTIONS),
    lines,
    usage: response.usage,
  };
}
