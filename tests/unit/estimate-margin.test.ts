import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeEstimateMargin,
  MATERIAL_ACTUAL_COMMENT_MAX,
  MATERIAL_ACTUAL_SUPPLIER_MAX,
  parseMaterialActualInput,
  type EstimateMarginSource,
} from "../../app/lib/estimates/margin";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

const TODAY = "2026-12-03";

function validFields(overrides: Record<string, string> = {}) {
  return {
    itemId: "",
    amount: "500",
    spentAt: TODAY,
    supplier: "",
    comment: "",
    ...overrides,
  };
}

function source(
  items: {
    id: string;
    kind?: string;
    costMinor: number;
    includedInVariant?: boolean;
  }[],
  costMinor: number,
  totalMinor: number,
): EstimateMarginSource {
  return {
    totalMinor,
    costMinor,
    sections: [
      {
        items: items.map((item) => ({
          id: item.id,
          kind: item.kind ?? "material",
          costMinor: item.costMinor,
          includedInVariant: item.includedInVariant ?? true,
        })),
      },
    ],
  };
}

describe("the material fact form", () => {
  it("accepts an estimate-level fact without a supplier", () => {
    const parsed = parseMaterialActualInput(form(validFields()));

    expect(parsed).toEqual({
      ok: true,
      value: {
        itemId: null,
        amountMinor: 50_000,
        spentAt: new Date(Date.UTC(2026, 11, 3)),
        supplier: null,
        comment: "",
      },
    });
  });

  it("accepts a line-level fact with supplier and comment", () => {
    const parsed = parseMaterialActualInput(
      form(
        validFields({
          itemId: "line-1",
          amount: "1 250,50",
          supplier: "  Стройбаза  ",
          comment: "  Плитка на стены ",
        }),
      ),
    );

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.itemId).toBe("line-1");
    expect(parsed.value.amountMinor).toBe(125_050);
    expect(parsed.value.supplier).toBe("Стройбаза");
    expect(parsed.value.comment).toBe("Плитка на стены");
  });

  it("rejects a missing amount, a zero amount and a missing date", () => {
    expect(
      parseMaterialActualInput(form(validFields({ amount: "" }))),
    ).toMatchObject({ ok: false, error: "Укажите сумму расхода больше нуля." });
    expect(
      parseMaterialActualInput(form(validFields({ amount: "0" }))),
    ).toMatchObject({ ok: false });
    expect(
      parseMaterialActualInput(form(validFields({ spentAt: "" }))),
    ).toMatchObject({ ok: false, error: "Укажите дату расхода." });
    expect(
      parseMaterialActualInput(form(validFields({ spentAt: "03.12.2026" }))),
    ).toMatchObject({ ok: false });
  });

  it("bounds the supplier and the comment", () => {
    expect(
      parseMaterialActualInput(
        form(
          validFields({
            supplier: "x".repeat(MATERIAL_ACTUAL_SUPPLIER_MAX + 1),
          }),
        ),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseMaterialActualInput(
        form(
          validFields({
            comment: "x".repeat(MATERIAL_ACTUAL_COMMENT_MAX + 1),
          }),
        ),
      ),
    ).toMatchObject({ ok: false });
  });
});

describe("plan versus fact", () => {
  it("without facts the margin is the ordinary plan margin", () => {
    const margin = computeEstimateMargin(
      source([{ id: "m1", costMinor: 40_000 }], 40_000, 100_000),
      [],
    );

    expect(margin).toMatchObject({
      planCostMinor: 40_000,
      materialPlanMinor: 40_000,
      factCostMinor: 0,
      costMinor: 40_000,
      marginMinor: 60_000,
      varianceMinor: 0,
      unassignedMinor: 0,
    });
    expect(margin.lines[0]).toEqual({
      itemId: "m1",
      plannedCostMinor: 40_000,
      actualMinor: 0,
      includedInVariant: true,
      costMinor: 40_000,
      varianceMinor: 0,
    });
  });

  it("an overrun lowers the margin and stays visible", () => {
    const margin = computeEstimateMargin(
      source([{ id: "m1", costMinor: 40_000 }], 40_000, 100_000),
      [{ itemId: "m1", amountMinor: 70_000 }],
    );

    expect(margin.factCostMinor).toBe(70_000);
    expect(margin.costMinor).toBe(70_000);
    expect(margin.varianceMinor).toBe(30_000);
    expect(margin.marginMinor).toBe(30_000);
    expect(margin.lines[0]?.varianceMinor).toBe(30_000);
  });

  it("a saving raises the margin", () => {
    const margin = computeEstimateMargin(
      source([{ id: "m1", costMinor: 40_000 }], 40_000, 100_000),
      [{ itemId: "m1", amountMinor: 25_000 }],
    );

    expect(margin.costMinor).toBe(25_000);
    expect(margin.varianceMinor).toBe(-15_000);
    expect(margin.marginMinor).toBe(75_000);
  });

  it("shows a negative margin instead of clamping it", () => {
    const margin = computeEstimateMargin(
      source([{ id: "m1", costMinor: 40_000 }], 40_000, 100_000),
      [{ itemId: "m1", amountMinor: 150_000 }],
    );

    expect(margin.costMinor).toBe(150_000);
    expect(margin.marginMinor).toBe(-50_000);
  });

  it("adds every fact of a line and every estimate-level fact", () => {
    const margin = computeEstimateMargin(
      source([{ id: "m1", costMinor: 10_000 }], 10_000, 100_000),
      [
        { itemId: "m1", amountMinor: 6_000 },
        { itemId: "m1", amountMinor: 4_500 },
        { itemId: null, amountMinor: 2_000 },
      ],
    );

    expect(margin.lines[0]?.actualMinor).toBe(10_500);
    expect(margin.factCostMinor).toBe(12_500);
    expect(margin.costMinor).toBe(12_500);
    expect(margin.unassignedMinor).toBe(2_000);
    expect(margin.marginMinor).toBe(87_500);
  });

  it("counts a non-material line in the plan but never as a material fact", () => {
    const margin = computeEstimateMargin(
      source(
        [
          { id: "w1", kind: "work", costMinor: 80_000 },
          { id: "m1", kind: "material", costMinor: 20_000 },
        ],
        100_000,
        200_000,
      ),
      [{ itemId: "m1", amountMinor: 30_000 }],
    );

    expect(margin.materialPlanMinor).toBe(20_000);
    expect(margin.planCostMinor).toBe(100_000);
    expect(margin.costMinor).toBe(110_000);
    expect(margin.marginMinor).toBe(90_000);
    expect(margin.lines).toHaveLength(1);
  });

  it("does not move the margin with a fact outside the active variant", () => {
    const margin = computeEstimateMargin(
      source(
        [
          { id: "m1", costMinor: 20_000, includedInVariant: true },
          { id: "m2", costMinor: 50_000, includedInVariant: false },
        ],
        20_000,
        100_000,
      ),
      [
        { itemId: "m1", amountMinor: 20_000 },
        { itemId: "m2", amountMinor: 90_000 },
      ],
    );

    expect(margin.factCostMinor).toBe(20_000);
    expect(margin.costMinor).toBe(20_000);
    expect(margin.lines[1]).toMatchObject({
      itemId: "m2",
      actualMinor: 90_000,
      includedInVariant: false,
      costMinor: 0,
      varianceMinor: 0,
    });
  });

  it("keeps every kopeck when many facts are summed", () => {
    const margin = computeEstimateMargin(
      source([{ id: "m1", costMinor: 99_999 }], 99_999, 150_000),
      [
        { itemId: "m1", amountMinor: 33_333 },
        { itemId: "m1", amountMinor: 33_333 },
        { itemId: "m1", amountMinor: 33_334 },
      ],
    );

    expect(margin.lines[0]?.actualMinor).toBe(100_000);
    expect(margin.varianceMinor).toBe(1);
  });

  it("always keeps cost, variance and margin consistent", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.array(fc.integer({ min: 0, max: 5_000_000 }), { maxLength: 8 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        (planned, total, facts, unassigned) => {
          const margin = computeEstimateMargin(
            source([{ id: "m1", costMinor: planned }], planned, total),
            [
              ...facts.map((amountMinor) => ({ itemId: "m1", amountMinor })),
              { itemId: null, amountMinor: unassigned },
            ],
          );

          expect(margin.costMinor).toBe(
            margin.planCostMinor + margin.varianceMinor,
          );
          expect(margin.marginMinor).toBe(
            margin.clientTotalMinor - margin.costMinor,
          );
          expect(margin.factCostMinor).toBe(
            (margin.lines[0]?.actualMinor ?? 0) + margin.unassignedMinor,
          );
          expect(Number.isSafeInteger(margin.marginMinor)).toBe(true);
        },
      ),
    );
  });

  it("never raises the margin when a fact grows", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        (planned, total, first, extra) => {
          const base = computeEstimateMargin(
            source([{ id: "m1", costMinor: planned }], planned, total),
            [{ itemId: "m1", amountMinor: first }],
          );
          const larger = computeEstimateMargin(
            source([{ id: "m1", costMinor: planned }], planned, total),
            [{ itemId: "m1", amountMinor: first + extra }],
          );

          expect(larger.marginMinor <= base.marginMinor).toBe(true);
          expect(larger.costMinor >= base.costMinor).toBe(true);
        },
      ),
    );
  });
});
