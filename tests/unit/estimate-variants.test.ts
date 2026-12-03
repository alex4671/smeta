import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  BUDGET_VARIANTS,
  budgetVariantLabel,
  computeVariantMoney,
  lineAppliesToVariant,
  readBudgetVariant,
  readVariantGroup,
  selectVariantItems,
  variantGroupLabel,
  type BudgetVariant,
  type MoneyLineInput,
} from "../../app/lib/estimates/variants";
import { NO_ADJUSTMENT } from "../../app/lib/estimates/totals";

function line(
  kind: "work" | "material" | "free",
  variantGroup: BudgetVariant | null,
  quantityMilli: number,
  unitPriceMinor: number,
  costPriceMinor = 0,
): MoneyLineInput {
  return {
    kind,
    variantGroup,
    quantityMilli,
    unitPriceMinor,
    costPriceMinor,
    clientVisible: true,
  };
}

function sections(items: MoneyLineInput[]) {
  return [{ items }];
}

describe("budget variant labels", () => {
  it("names the three offers and reads an unknown value as standard", () => {
    expect(budgetVariantLabel("standard")).toBe("Стандарт");
    expect(budgetVariantLabel("comfort")).toBe("Комфорт");
    expect(budgetVariantLabel("premium")).toBe("Премиум");
    expect(readBudgetVariant("unknown")).toBe("standard");
    expect(readBudgetVariant(null)).toBe("standard");
  });

  it("treats a missing group as common and an unknown group as common", () => {
    expect(readVariantGroup(null)).toBeNull();
    expect(readVariantGroup("")).toBeNull();
    expect(readVariantGroup("unknown")).toBeNull();
    expect(readVariantGroup("comfort")).toBe("comfort");
    expect(variantGroupLabel(null)).toBe("Общий");
    expect(variantGroupLabel("premium")).toBe("Премиум");
  });
});

describe("which lines belong to a variant", () => {
  it("keeps works and common lines in every offer", () => {
    const work = line("work", null, 1_000, 100);

    expect(
      BUDGET_VARIANTS.map((variant) => lineAppliesToVariant(work, variant)),
    ).toEqual([true, true, true]);

    for (const group of [null, "standard", "comfort", "premium"] as const) {
      const item = line("material", group, 1_000, 100);
      const expected =
        group === null
          ? [true, true, true]
          : BUDGET_VARIANTS.map((variant) => variant === group);

      expect(
        BUDGET_VARIANTS.map((variant) => lineAppliesToVariant(item, variant)),
      ).toEqual(expected);
    }
  });

  it("applies a group to a free line and to a material, never to a work", () => {
    expect(
      lineAppliesToVariant(
        { kind: "free", variantGroup: "comfort" },
        "standard",
      ),
    ).toBe(false);
    expect(
      lineAppliesToVariant(
        { kind: "material", variantGroup: "premium" },
        "premium",
      ),
    ).toBe(true);
    expect(
      lineAppliesToVariant(
        { kind: "work", variantGroup: "premium" },
        "standard",
      ),
    ).toBe(true);
    expect(lineAppliesToVariant({ variantGroup: "premium" }, "standard")).toBe(
      true,
    );
  });

  it("selects items without changing their order", () => {
    const items = [
      line("work", null, 1_000, 100),
      line("material", "standard", 1_000, 100),
      line("material", "comfort", 1_000, 100),
      line("free", "standard", 1_000, 100),
    ];

    expect(
      selectVariantItems(items, "standard").map((item) => item.variantGroup),
    ).toEqual([null, "standard", "standard"]);
    expect(
      selectVariantItems(items, "comfort").map((item) => item.variantGroup),
    ).toEqual([null, "comfort"]);
    expect(
      selectVariantItems(items, "premium").map((item) => item.variantGroup),
    ).toEqual([null]);
  });
});

describe("totals of the three offers", () => {
  const items = [
    // 10 m² of work: 10 × 1 000 ₽ = 10 000 ₽, cost 5 000 ₽.
    line("work", null, 10_000, 100_000, 50_000),
    // 10 m² of standard tile: 1 000 ₽, cost 500 ₽.
    line("material", "standard", 10_000, 10_000, 5_000),
    // 10 m² of comfort tile: 2 000 ₽, cost 1 000 ₽.
    line("material", "comfort", 10_000, 20_000, 10_000),
    // 10 m² of premium tile: 3 000 ₽, cost 1 500 ₽.
    line("material", "premium", 10_000, 30_000, 15_000),
    // A common free line: 1 × 50 ₽.
    line("free", null, 1_000, 5_000),
  ];

  it("runs the one totals module over each selected line set", () => {
    const money = computeVariantMoney(sections(items), NO_ADJUSTMENT);

    expect(money.standard.totalMinor).toBe(1_105_000);
    expect(money.comfort.totalMinor).toBe(1_205_000);
    expect(money.premium.totalMinor).toBe(1_305_000);
    expect(money.standard.costMinor).toBe(550_000);
    expect(money.comfort.costMinor).toBe(600_000);
    expect(money.premium.costMinor).toBe(650_000);
    expect(money.standard.marginMinor).toBe(555_000);
    expect(money.comfort.marginMinor).toBe(605_000);
    expect(money.premium.marginMinor).toBe(655_000);
  });

  it("applies the document adjustment once per offer", () => {
    const money = computeVariantMoney(sections(items), {
      kind: "discount",
      basisPoints: 1_000,
    });

    expect(money.standard.adjustmentMinor).toBe(-110_500);
    expect(money.standard.totalMinor).toBe(994_500);
    expect(money.comfort.adjustmentMinor).toBe(-120_500);
    expect(money.premium.adjustmentMinor).toBe(-130_500);
  });

  it("keeps a hidden line out of the client total but inside the cost", () => {
    const money = computeVariantMoney(
      sections([
        line("work", null, 1_000, 100_000),
        {
          ...line("material", "comfort", 1_000, 50_000, 20_000),
          clientVisible: false,
        },
      ]),
      NO_ADJUSTMENT,
    );

    expect(money.comfort.subtotalMinor).toBe(100_000);
    expect(money.comfort.totalMinor).toBe(100_000);
    expect(money.comfort.costMinor).toBe(20_000);
    expect(money.comfort.marginMinor).toBe(80_000);
  });

  it("is idempotent: the same lines and variant produce the same map", () => {
    const first = computeVariantMoney(sections(items), NO_ADJUSTMENT);
    const second = computeVariantMoney(sections(items), NO_ADJUSTMENT);

    expect(second).toEqual(first);
    expect(selectVariantItems(items, "comfort")).toEqual(
      selectVariantItems(selectVariantItems(items, "comfort"), "comfort"),
    );
  });

  it("does not depend on the order of sections or lines", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom("work", "material", "free"),
            variantGroup: fc.constantFrom(
              null,
              "standard",
              "comfort",
              "premium",
            ),
            quantityMilli: fc.integer({ min: 0, max: 100_000 }),
            unitPriceMinor: fc.integer({ min: 0, max: 100_000 }),
            costPriceMinor: fc.integer({ min: 0, max: 100_000 }),
          }),
          { maxLength: 12 },
        ),
        (rows) => {
          const generated = rows.map((row) =>
            line(
              row.kind as "work" | "material" | "free",
              row.variantGroup as BudgetVariant | null,
              row.quantityMilli,
              row.unitPriceMinor,
              row.costPriceMinor,
            ),
          );
          const forward = computeVariantMoney(
            sections(generated),
            NO_ADJUSTMENT,
          );
          const backwardItems = generated.map(
            (_, index) => generated[generated.length - 1 - index]!,
          );
          const backward = computeVariantMoney(
            sections(backwardItems),
            NO_ADJUSTMENT,
          );

          expect(
            BUDGET_VARIANTS.map((variant) => backward[variant].totalMinor),
          ).toEqual(
            BUDGET_VARIANTS.map((variant) => forward[variant].totalMinor),
          );
          expect(
            BUDGET_VARIANTS.map((variant) => backward[variant].costMinor),
          ).toEqual(
            BUDGET_VARIANTS.map((variant) => forward[variant].costMinor),
          );
        },
      ),
    );
  });

  it("only changes the offer whose group the line carries", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BUDGET_VARIANTS),
        fc.integer({ min: 1, max: 100_000 }),
        (group, amount) => {
          const before = computeVariantMoney(sections(items), NO_ADJUSTMENT);
          const after = computeVariantMoney(
            sections([...items, line("material", group, 1_000, amount)]),
            NO_ADJUSTMENT,
          );

          const deltas = BUDGET_VARIANTS.map(
            (variant) => after[variant].totalMinor - before[variant].totalMinor,
          );

          expect(deltas).toEqual(
            BUDGET_VARIANTS.map((variant) => (variant === group ? amount : 0)),
          );
        },
      ),
    );
  });

  it("adds a common line to every offer equally", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100_000 }), (amount) => {
        const before = computeVariantMoney(sections(items), NO_ADJUSTMENT);
        const after = computeVariantMoney(
          sections([...items, line("free", null, 1_000, amount)]),
          NO_ADJUSTMENT,
        );

        expect(
          BUDGET_VARIANTS.map(
            (variant) => after[variant].totalMinor - before[variant].totalMinor,
          ),
        ).toEqual(BUDGET_VARIANTS.map(() => amount));
      }),
    );
  });
});
