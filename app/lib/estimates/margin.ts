/**
 * Plan versus fact for material purchases and the margin it produces. Pure
 * rules: the editor, the server read and the tests all use this module.
 *
 * The plan already lives on every estimate line as its purchase cost; a fact
 * is a separate row and never rewrites that plan. A material line with at
 * least one recorded actual is counted at the actual amount, a line without
 * one keeps its planned cost, and a fact recorded for the whole estimate adds
 * to the cost once. Only material lines of the active budget variant take
 * part, so switching the offer does not silently borrow another offer's
 * purchases.
 *
 * All money is integer kopeck. The result can be a negative margin: that is a
 * real state the owner must see, not an error.
 */
import { parseRubMinor } from "../utils/money";
import { parseDateInput, type ParseResult } from "./inputs";

export const MATERIAL_ACTUAL_AMOUNT_MAX_MINOR = 1_000_000_000_000;
export const MATERIAL_ACTUAL_SUPPLIER_MAX = 200;
export const MATERIAL_ACTUAL_COMMENT_MAX = 1000;

export type MaterialActualInput = {
  /** The material line, or null for a purchase that belongs to the estimate. */
  itemId: string | null;
  amountMinor: number;
  spentAt: Date;
  supplier: string | null;
  comment: string;
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/**
 * Parse the fact form. A date is required because a purchase without one
 * cannot be placed on the plan-versus-fact timeline; the supplier and the
 * comment are optional.
 */
export function parseMaterialActualInput(
  formData: FormData,
): ParseResult<MaterialActualInput> {
  const rawItemId = text(formData, "itemId");
  const itemId = rawItemId.length === 0 ? null : rawItemId;
  const amountMinor = parseRubMinor(text(formData, "amount"));

  if (
    amountMinor === null ||
    amountMinor <= 0 ||
    amountMinor > MATERIAL_ACTUAL_AMOUNT_MAX_MINOR
  ) {
    return { ok: false, error: "Укажите сумму расхода больше нуля." };
  }

  const spentAt = parseDateInput(text(formData, "spentAt"));

  if (!spentAt.ok) return spentAt;
  if (spentAt.value === null) {
    return { ok: false, error: "Укажите дату расхода." };
  }

  const supplier = text(formData, "supplier");
  const comment = text(formData, "comment");

  if (supplier.length > MATERIAL_ACTUAL_SUPPLIER_MAX) {
    return {
      ok: false,
      error:
        "Поставщик не длиннее " + MATERIAL_ACTUAL_SUPPLIER_MAX + " символов.",
    };
  }

  if (comment.length > MATERIAL_ACTUAL_COMMENT_MAX) {
    return {
      ok: false,
      error:
        "Комментарий не длиннее " + MATERIAL_ACTUAL_COMMENT_MAX + " символов.",
    };
  }

  return {
    ok: true,
    value: {
      itemId,
      amountMinor,
      spentAt: spentAt.value,
      supplier: supplier.length === 0 ? null : supplier,
      comment,
    },
  };
}

/** One material line as the plan knows it, with its place in the offer. */
export type MaterialPlanLine = {
  itemId: string;
  plannedCostMinor: number;
  includedInVariant: boolean;
};

/** One recorded fact: a material line, or null for the whole estimate. */
export type MaterialActualAmount = {
  itemId: string | null;
  amountMinor: number;
};

export type MaterialLineMargin = {
  itemId: string;
  plannedCostMinor: number;
  /** Every fact for this line, including facts outside the active variant. */
  actualMinor: number;
  includedInVariant: boolean;
  /** What this line adds to the effective cost; zero outside the offer. */
  costMinor: number;
  /** Actual minus plan when the line is part of the offer and has facts. */
  varianceMinor: number;
};

export type EstimateMargin = {
  clientTotalMinor: number;
  /** The planned cost of the active offer, as the estimate already computes it. */
  planCostMinor: number;
  /** Planned cost of the material lines of the active offer. */
  materialPlanMinor: number;
  /** Facts of the active offer plus the estimate-level facts. */
  factCostMinor: number;
  /** Plan adjusted by the recorded facts: the cost used for the margin. */
  costMinor: number;
  marginMinor: number;
  /** Cost minus plan: positive when facts ran over the plan. */
  varianceMinor: number;
  lines: MaterialLineMargin[];
  /** Facts recorded for the estimate as a whole. */
  unassignedMinor: number;
};

export type EstimateMarginSource = {
  totalMinor: number;
  costMinor: number;
  sections: readonly {
    items: readonly {
      id: string;
      kind: string;
      costMinor: number;
      includedInVariant: boolean;
    }[];
  }[];
};

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(name + " must be a non-negative safe integer.");
  }
}

function safeSigned(value: bigint, name: string): number {
  if (
    value < BigInt(Number.MIN_SAFE_INTEGER) ||
    value > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error(name + " is outside the safe integer range.");
  }

  return Number(value);
}

/**
 * Compare the plan with every recorded fact and derive the margin. The result
 * never hides an overrun: a fact above plan lowers the margin and shows up as
 * a positive variance without blocking anything.
 */
export function computeEstimateMargin(
  source: EstimateMarginSource,
  actuals: readonly MaterialActualAmount[],
): EstimateMargin {
  const materialLines: MaterialPlanLine[] = source.sections.flatMap((section) =>
    section.items
      .filter((item) => item.kind === "material")
      .map((item) => ({
        itemId: item.id,
        plannedCostMinor: item.costMinor,
        includedInVariant: item.includedInVariant,
      })),
  );
  const known = new Map(
    materialLines.map((line) => [line.itemId, line] as const),
  );
  const actualByLine = new Map<string | null, bigint>();
  let unassigned = 0n;

  for (const actual of actuals) {
    assertNonNegativeInteger(actual.amountMinor, "Material actual");

    // A fact for a line that is gone still represents real money; counting it
    // as an estimate-level purchase is safer than dropping it.
    const key =
      actual.itemId !== null && known.has(actual.itemId) ? actual.itemId : null;

    actualByLine.set(
      key,
      (actualByLine.get(key) ?? 0n) + BigInt(actual.amountMinor),
    );
  }

  unassigned = actualByLine.get(null) ?? 0n;

  let materialPlan = 0n;
  let factCost = 0n;
  let planAdjustment = 0n;

  const lines = materialLines.map<MaterialLineMargin>((line) => {
    assertNonNegativeInteger(line.plannedCostMinor, "Planned material cost");

    const planned = BigInt(line.plannedCostMinor);
    const actual = actualByLine.get(line.itemId) ?? 0n;
    // A recorded row is a fact even when its amount is zero; only a missing
    // row falls back to the plan.
    const hasActual = actualByLine.has(line.itemId);

    if (line.includedInVariant) {
      materialPlan += planned;
      factCost += actual;
      if (hasActual) planAdjustment += actual - planned;
    }

    return {
      itemId: line.itemId,
      plannedCostMinor: line.plannedCostMinor,
      actualMinor: safeSigned(actual, "Material actual line"),
      includedInVariant: line.includedInVariant,
      costMinor: line.includedInVariant
        ? safeSigned(hasActual ? actual : planned, "Material line cost")
        : 0,
      varianceMinor:
        line.includedInVariant && hasActual
          ? safeSigned(actual - planned, "Material variance")
          : 0,
    };
  });

  assertNonNegativeInteger(source.costMinor, "Plan cost");
  assertNonNegativeInteger(source.totalMinor, "Client total");

  const planCost = BigInt(source.costMinor);
  const cost = planCost + planAdjustment + unassigned;
  const margin = BigInt(source.totalMinor) - cost;

  return {
    clientTotalMinor: source.totalMinor,
    planCostMinor: source.costMinor,
    materialPlanMinor: safeSigned(materialPlan, "Material plan"),
    factCostMinor: safeSigned(factCost + unassigned, "Fact cost"),
    costMinor: safeSigned(cost, "Cost with facts"),
    marginMinor: safeSigned(margin, "Margin"),
    varianceMinor: safeSigned(cost - planCost, "Cost variance"),
    lines,
    unassignedMinor: safeSigned(unassigned, "Unassigned facts"),
  };
}
