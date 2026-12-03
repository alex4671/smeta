/**
 * The AI provider seam.
 *
 * Every model call goes through this interface. `draftEstimate`, `auditEstimate`
 * and `parseFloorPlan` are wired to routes and the logging seam; `parsePriceList`
 * is still declared for its own ticket. A provider that cannot honestly read a
 * kind of input returns `supported: false` instead of imitating recognition.
 *
 * A provider returns names, units and quantities, never prices. The mapping
 * below resolves every known line against the owner's catalogue and leaves an
 * unknown line without a price, so a model cannot invent money.
 */
import { z } from "zod";

import type {
  EstimateImportColumns,
  EstimateImportFormat,
} from "./estimate-import";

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

/**
 * Facts a follow-up message may use. There is no phone, email, address or
 * share token here: the model writes the wording, while the server appends the
 * real link and never hands a bearer URL to the provider.
 */
export type AiSalesFollowUpInput = {
  contractorName: string | null;
  clientName: string | null;
  estimateTitle: string;
  objectName: string | null;
  /** Already formatted, e.g. "120 000 ₽". */
  amountLabel: string;
  /** Whole days since the first open, or null when it is unknown. */
  daysSinceView: number | null;
};

export type AiSalesFollowUpResponse = {
  message: string;
  usage: AiDraftUsage;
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

/**
 * A line handed to the audit provider. It intentionally has no price, client,
 * phone or address: the model is asked for questions and possible gaps, while
 * every money figure in the report comes from the owner's catalogue or the
 * regional index on the server.
 */
export type AiAuditLine = {
  rowNumber: number;
  name: string;
  unit: string;
  quantityMilli: number;
  section: string;
  /** The catalogue position the line matched, when there is one. */
  catalogueName: string | null;
};

export type AiAuditDocument = {
  regionName: string | null;
  lines: AiAuditLine[];
  /** Already-known finding kinds, so the model does not repeat them blindly. */
  factKinds: string[];
  assumptionKinds: string[];
};

export type AiAuditEstimateInput = {
  /** Legacy placeholder call; no document means "not supported". */
  estimateId?: string;
  audit?: AiAuditDocument;
};

export type AiAuditGap = {
  name: string;
  reason: string;
  lineRefs: number[];
};

export type AiAuditResponse = {
  /** Optional for the stopped-placeholder test, absent on a real answer. */
  supported?: true;
  gaps: AiAuditGap[];
  questions: string[];
  usage: AiDraftUsage;
};

export type AiAuditResult = AiAuditResponse | AiUnsupportedResult;

/**
 * A room a floor-plan provider returns. It has no price and no estimate line:
 * the route maps it against the owner's catalogue after the contractor has
 * checked every measurement.
 */
export type AiFloorPlanRoom = {
  name: string;
  /** Integer thousandths of a square metre: 20.5 m² is 20500. */
  areaMilli: number;
  doors: number;
  windows: number;
  arches: number;
};

export type AiFloorPlanInput = {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
};

export type AiFloorPlanResponse = {
  supported?: true;
  title: string;
  rooms: AiFloorPlanRoom[];
  questions: string[];
  usage: AiDraftUsage;
};

export type AiFloorPlanResult = AiFloorPlanResponse | AiUnsupportedResult;

/**
 * The header row of an uploaded old estimate and nothing else. The model is
 * asked to label columns; it never receives the document's data rows, its
 * prices or a client's name. The deterministic reader then parses every cell
 * on the server.
 */
export type AiEstimateFileInput = {
  format: EstimateImportFormat;
  headers: readonly string[];
};

export type AiEstimateFileResponse = {
  supported?: true;
  columns: EstimateImportColumns;
  usage: AiDraftUsage;
};

export type AiEstimateFileResult = AiEstimateFileResponse | AiUnsupportedResult;

/**
 * The one interface the route and the logger use. A future ticket may add
 * options (file kind, audit depth) without a second provider factory.
 */
export interface AiProvider {
  id: AiProviderId;
  model: string;
  draftEstimate(input: AiDraftInput): Promise<AiDraftResponse>;
  parsePriceList(input: AiParsePriceListInput): Promise<AiUnsupportedResult>;
  auditEstimate(input: AiAuditEstimateInput): Promise<AiAuditResult>;
  parseFloorPlan(input: AiFloorPlanInput): Promise<AiFloorPlanResult>;
  /**
   * Optional: a provider that cannot write a follow-up leaves the
   * deterministic template in place, and the panel still works without a model.
   */
  draftSalesFollowUp?(
    input: AiSalesFollowUpInput,
  ): Promise<AiSalesFollowUpResponse>;
  /**
   * Optional: a provider that cannot label a table leaves the deterministic
   * header heuristic in place, and the import still works without a model.
   */
  parseEstimateFile?(input: AiEstimateFileInput): Promise<AiEstimateFileResult>;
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

/** More than five possible gaps would read as a rewrite, not a review. */
export const AI_AUDIT_MAX_GAPS = 5;
export const AI_AUDIT_MAX_QUESTIONS = 6;
export const AI_AUDIT_MAX_LINE_REFS = 20;

const auditGapSchema = z.object({
  name: z.string().trim().max(200).default(""),
  reason: z.string().trim().max(500).default(""),
  lineRefs: z
    .array(z.coerce.number().int().min(0).max(1_000_000))
    .max(AI_AUDIT_MAX_LINE_REFS)
    .default([]),
});

/**
 * The structured-output schema for an audit. There is no price, amount or
 * cost field: a model cannot invent money because there is nowhere to put it.
 */
export const auditObjectSchema = z.object({
  gaps: z.array(auditGapSchema).max(AI_AUDIT_MAX_GAPS).default([]),
  questions: z
    .array(z.string().trim().min(1).max(500))
    .max(AI_AUDIT_MAX_QUESTIONS)
    .default([]),
});

export function parseAuditContent(value: unknown): {
  gaps: AiAuditGap[];
  questions: string[];
} {
  const parsed = auditObjectSchema.parse(value);

  return {
    gaps: parsed.gaps.map((gap) => ({
      name: gap.name,
      reason: gap.reason,
      lineRefs: [...new Set(gap.lineRefs)].slice(0, AI_AUDIT_MAX_LINE_REFS),
    })),
    questions: parsed.questions,
  };
}

/** Validate a complete audit answer, including its accounting. */
export function parseAuditResponse(value: unknown): AiAuditResponse {
  const content = parseAuditContent(value);
  const usage = z
    .object({
      inputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      outputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    })
    .parse((value as { usage?: unknown }).usage ?? {});

  return { ...content, usage };
}

/** More than 50 rooms would be a building, not a private flat. */
export const AI_FLOOR_PLAN_MAX_ROOMS = 50;
export const AI_FLOOR_PLAN_NAME_MAX = 80;
export const AI_FLOOR_PLAN_MAX_AREA_MILLI = 10_000_000;
export const AI_FLOOR_PLAN_MAX_OPENINGS = 50;
export const AI_FLOOR_PLAN_MAX_QUESTIONS = 3;

const floorPlanRoomSchema = z.object({
  name: z.string().trim().min(1).max(AI_FLOOR_PLAN_NAME_MAX),
  areaMilli: z.coerce.number().int().min(1).max(AI_FLOOR_PLAN_MAX_AREA_MILLI),
  doors: z.coerce
    .number()
    .int()
    .min(0)
    .max(AI_FLOOR_PLAN_MAX_OPENINGS)
    .default(0),
  windows: z.coerce
    .number()
    .int()
    .min(0)
    .max(AI_FLOOR_PLAN_MAX_OPENINGS)
    .default(0),
  arches: z.coerce
    .number()
    .int()
    .min(0)
    .max(AI_FLOOR_PLAN_MAX_OPENINGS)
    .default(0),
});

/**
 * The structured shape a floor-plan provider must return. A room has area and
 * openings only; a money field does not exist, so a model cannot invent a
 * price here.
 */
export const floorPlanObjectSchema = z.object({
  title: z.string().trim().max(AI_TITLE_MAX).default(""),
  rooms: z.array(floorPlanRoomSchema).max(AI_FLOOR_PLAN_MAX_ROOMS).default([]),
  questions: z
    .array(z.string().trim().min(1).max(500))
    .max(AI_FLOOR_PLAN_MAX_QUESTIONS)
    .default([]),
});

export function parseFloorPlanContent(value: unknown): {
  title: string;
  rooms: AiFloorPlanRoom[];
  questions: string[];
} {
  const parsed = floorPlanObjectSchema.parse(value);

  return {
    title: parsed.title,
    rooms: parsed.rooms.map((room) => ({
      name: room.name,
      areaMilli: room.areaMilli,
      doors: room.doors,
      windows: room.windows,
      arches: room.arches,
    })),
    questions: parsed.questions,
  };
}

/** Validate a complete provider answer, including its accounting. */
export function parseFloorPlanResponse(value: unknown): AiFloorPlanResponse {
  const content = parseFloorPlanContent(value);
  const usage = z
    .object({
      inputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      outputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    })
    .parse((value as { usage?: unknown }).usage ?? {});

  return { ...content, usage };
}

/**
 * The flat structured-output shape for column labels. Indexes are zero-based
 * positions in the header row; null means "not found". There is no field for a
 * row, a price or a document name, so the model cannot return them.
 */
export const estimateImportColumnsObjectSchema = z.object({
  name: z.coerce.number().int().min(0).max(500).nullable(),
  unit: z.coerce.number().int().min(0).max(500).nullable(),
  quantity: z.coerce.number().int().min(0).max(500).nullable(),
  price: z.coerce.number().int().min(0).max(500).nullable(),
  section: z.coerce.number().int().min(0).max(500).nullable(),
  kind: z.coerce.number().int().min(0).max(500).nullable(),
});

export function parseEstimateFileContent(
  value: unknown,
): EstimateImportColumns {
  const parsed = estimateImportColumnsObjectSchema.parse(value);

  return {
    name: parsed.name,
    unit: parsed.unit,
    quantity: parsed.quantity,
    price: parsed.price,
    section: parsed.section,
    kind: parsed.kind,
  };
}

export const AI_FOLLOW_UP_MESSAGE_MAX = 1_000;

/**
 * A follow-up answer has exactly one field: the message. There is no price,
 * date, discount or link field, so a model cannot invent one.
 */
export const salesFollowUpObjectSchema = z.object({
  message: z.string().trim().min(1).max(AI_FOLLOW_UP_MESSAGE_MAX),
});

export function parseSalesFollowUpResponse(
  value: unknown,
): AiSalesFollowUpResponse {
  const parsed = salesFollowUpObjectSchema.parse(value);
  const usage = z
    .object({
      inputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      outputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    })
    .parse((value as { usage?: unknown }).usage ?? {});

  return { message: parsed.message, usage };
}

/** Validate a complete column-labelling answer, including its accounting. */
export function parseEstimateFileResponse(
  value: unknown,
): AiEstimateFileResponse {
  const columns = parseEstimateFileContent(
    (value as { columns?: unknown }).columns ?? value,
  );
  const usage = z
    .object({
      inputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      outputTokens: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    })
    .parse((value as { usage?: unknown }).usage ?? {});

  return { columns, usage };
}
