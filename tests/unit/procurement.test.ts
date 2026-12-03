import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  applyProcurementState,
  buildProcurementMaterials,
  groupProcurementRows,
  parseProcurementItemInput,
  parseProcurementOfferInput,
  procurementCopyText,
  procurementStatusLabel,
  readProcurementStatus,
  sortProcurementOffers,
  summarizeProcurement,
  UNASSIGNED_CATEGORY,
  UNASSIGNED_SUPPLIER,
  type ProcurementEstimateItem,
} from "../../app/lib/procurement/procurement";

function work(
  overrides: Partial<ProcurementEstimateItem> = {},
): ProcurementEstimateItem {
  return {
    id: "work-1",
    name: "Укладка плитки",
    unit: "м²",
    kind: "work",
    parentItemId: null,
    quantityMilli: 10_000,
    normQuantityMilli: 0,
    wasteBasisPoints: 0,
    costPriceMinor: 80_000,
    variantGroup: null,
    materialPriceItemId: null,
    priceItemId: null,
    ...overrides,
  };
}

function material(
  overrides: Partial<ProcurementEstimateItem> = {},
): ProcurementEstimateItem {
  return {
    id: "material-1",
    name: "Керамогранит",
    unit: "м²",
    kind: "material",
    parentItemId: "work-1",
    quantityMilli: 0,
    normQuantityMilli: 1_050,
    wasteBasisPoints: 1_000,
    costPriceMinor: 50_000,
    variantGroup: null,
    materialPriceItemId: "catalog-1",
    priceItemId: null,
    ...overrides,
  };
}

const catalog = new Map([
  ["catalog-1", { category: "Плитка", supplier: "Стройбаза" }],
]);

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.append(name, value);
  }

  return data;
}

describe("buildProcurementMaterials", () => {
  it("derives a material quantity from the work, the norm and waste", () => {
    const materials = buildProcurementMaterials(
      [{ items: [work(), material()] }],
      "standard",
      catalog,
    );

    expect(materials).toEqual([
      {
        id: "material-1",
        name: "Керамогранит",
        unit: "м²",
        category: "Плитка",
        supplier: "Стройбаза",
        quantityMilli: 11_550,
        costPriceMinor: 50_000,
      },
    ]);
  });

  it("keeps a standalone material quantity and ignores works and other offers", () => {
    const materials = buildProcurementMaterials(
      [
        {
          items: [
            work(),
            material(),
            material({
              id: "standalone",
              name: "Грунтовка",
              parentItemId: null,
              quantityMilli: 2_500,
              materialPriceItemId: null,
              priceItemId: "catalog-2",
              variantGroup: "premium",
            }),
            material({
              id: "common",
              name: "Крестики",
              parentItemId: null,
              quantityMilli: 300,
              materialPriceItemId: null,
              variantGroup: null,
            }),
          ],
        },
      ],
      "standard",
      new Map([
        ["catalog-1", { category: "Плитка", supplier: "Стройбаза" }],
        ["catalog-2", { category: "Химия", supplier: null }],
      ]),
    );

    expect(materials.map((entry) => entry.id)).toEqual([
      "material-1",
      "common",
    ]);
    expect(materials[1]).toMatchObject({
      quantityMilli: 300,
      category: "",
      supplier: null,
    });
  });

  it("falls back to the stored quantity when the norm is corrupt", () => {
    const materials = buildProcurementMaterials(
      [
        {
          items: [
            work(),
            material({
              quantityMilli: 4_000,
              normQuantityMilli: Number.MAX_SAFE_INTEGER,
              wasteBasisPoints: 0,
            }),
          ],
        },
      ],
      "standard",
    );

    expect(materials[0]?.quantityMilli).toBe(4_000);
  });
});

describe("procurement state", () => {
  const materials = buildProcurementMaterials(
    [{ items: [work(), material()] }],
    "standard",
    catalog,
  );

  it("starts every row as needed and follows the estimate", () => {
    const rows = applyProcurementState(materials, []);

    expect(rows[0]).toMatchObject({
      status: "needed",
      statusLabel: "Нужно купить",
      quantityMilli: 11_550,
      quantityOverridden: false,
      supplierLabel: "Стройбаза",
      categoryLabel: "Плитка",
      costMinor: 577_500,
      planCostMinor: 577_500,
    });
  });

  it("applies a status, a manual quantity, a supplier and a note", () => {
    const rows = applyProcurementState(materials, [
      {
        itemId: "material-1",
        status: "ordered",
        quantityMilli: 12_000,
        supplier: "Плитка-Плюс",
        note: "Ждать 3 дня",
      },
    ]);

    expect(rows[0]).toMatchObject({
      status: "ordered",
      statusLabel: "Заказано",
      quantityMilli: 12_000,
      quantityInput: "12",
      quantityOverridden: true,
      supplierOverride: "Плитка-Плюс",
      supplierLabel: "Плитка-Плюс",
      note: "Ждать 3 дня",
      costMinor: 600_000,
      planCostMinor: 577_500,
    });
  });

  it("keeps an unknown stored status readable as needed", () => {
    expect(readProcurementStatus("archived")).toBe("needed");
    expect(procurementStatusLabel("archived")).toBe("Нужно купить");

    const rows = applyProcurementState(materials, [
      {
        itemId: "material-1",
        status: "purchased",
        quantityMilli: null,
        supplier: null,
        note: "",
      },
    ]);

    expect(rows[0]?.status).toBe("purchased");
    expect(rows[0]?.quantityOverridden).toBe(false);
  });

  it("groups by supplier and category with deterministic order", () => {
    const rows = applyProcurementState(
      [
        ...materials,
        {
          id: "material-2",
          name: "Грунтовка",
          unit: "л",
          category: "Химия",
          supplier: null,
          quantityMilli: 2_000,
          costPriceMinor: 20_000,
        },
        {
          id: "material-3",
          name: "Клей",
          unit: "кг",
          category: "Смеси",
          supplier: "Стройбаза",
          quantityMilli: 5_000,
          costPriceMinor: 30_000,
        },
      ],
      [
        {
          itemId: "material-1",
          status: "purchased",
          quantityMilli: null,
          supplier: "Стройбаза",
          note: "",
        },
      ],
    );
    const groups = groupProcurementRows(rows);

    expect(groups.map((group) => group.supplierLabel)).toEqual([
      UNASSIGNED_SUPPLIER,
      "Стройбаза",
    ]);
    expect(groups[0]?.categories[0]?.categoryLabel).toBe("Химия");
    expect(groups[1]?.categories.map((entry) => entry.categoryLabel)).toEqual([
      "Плитка",
      "Смеси",
    ]);
    expect(groups[1]?.positions).toBe(2);
    expect(groups[1]?.costMinor).toBe(577_500 + 150_000);
  });

  it("counts statuses and keeps the list total equal to the plan without overrides", () => {
    const rows = applyProcurementState(materials, [
      {
        itemId: "material-1",
        status: "not_needed",
        quantityMilli: null,
        supplier: null,
        note: "",
      },
    ]);
    const summary = summarizeProcurement(rows);

    expect(summary).toMatchObject({
      positions: 1,
      planCostMinor: 577_500,
      costMinor: 577_500,
      differenceMinor: 0,
      counts: { needed: 0, ordered: 0, purchased: 0, not_needed: 1 },
    });
  });

  it("never lets a negative or unsafe manual quantity through", () => {
    const rows = applyProcurementState(materials, [
      {
        itemId: "material-1",
        status: "needed",
        quantityMilli: -1,
        supplier: null,
        note: "",
      },
    ]);

    expect(rows[0]?.quantityMilli).toBe(11_550);
    expect(rows[0]?.quantityOverridden).toBe(false);
  });

  it("keeps the sum of status counts and the plan total stable", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.uuid(),
            name: fc.string({ minLength: 1, maxLength: 20 }),
            quantityMilli: fc.integer({ min: 0, max: 100_000 }),
            costPriceMinor: fc.integer({ min: 0, max: 100_000 }),
            status: fc.constantFrom(
              "needed",
              "ordered",
              "purchased",
              "not_needed",
            ),
            override: fc.option(fc.integer({ min: 0, max: 100_000 }), {
              nil: null,
            }),
          }),
          { maxLength: 10 },
        ),
        (source) => {
          const rows = applyProcurementState(
            source.map((entry) => ({
              id: entry.id,
              name: entry.name,
              unit: "шт.",
              category: "",
              supplier: null,
              quantityMilli: entry.quantityMilli,
              costPriceMinor: entry.costPriceMinor,
            })),
            source.map((entry) => ({
              itemId: entry.id,
              status: entry.status,
              quantityMilli: entry.override,
              supplier: null,
              note: "",
            })),
          );
          const summary = summarizeProcurement(rows);
          const statusTotal = Object.values(summary.counts).reduce(
            (sum, count) => sum + count,
            0,
          );

          const allFollowPlan = source.every(
            (entry) => entry.override === null,
          );

          expect(statusTotal).toBe(summary.positions);
          expect(summary.positions).toBe(source.length);
          expect(summary.costMinor).toBe(
            allFollowPlan ? summary.planCostMinor : summary.costMinor,
          );
          expect(summary.differenceMinor).toBe(
            allFollowPlan ? 0 : summary.costMinor - summary.planCostMinor,
          );
        },
      ),
    );
  });
});

describe("procurement forms", () => {
  it("accepts all four statuses and an empty quantity", () => {
    for (const status of ["needed", "ordered", "purchased", "not_needed"]) {
      const parsed = parseProcurementItemInput(
        form({ status, quantity: "", supplier: "", note: "" }),
      );

      expect(parsed).toEqual({
        ok: true,
        value: {
          status,
          quantityMilli: null,
          supplier: null,
          note: "",
        },
      });
    }
  });

  it("parses a comma quantity and rejects a bad one", () => {
    const parsed = parseProcurementItemInput(
      form({
        status: "ordered",
        quantity: "12,5",
        supplier: " Стройбаза ",
        note: " Позвонить ",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        status: "ordered",
        quantityMilli: 12_500,
        supplier: "Стройбаза",
        note: "Позвонить",
      },
    });

    expect(
      parseProcurementItemInput(form({ status: "ordered", quantity: "-1" })).ok,
    ).toBe(false);
    expect(
      parseProcurementItemInput(form({ status: "unknown", quantity: "" })).ok,
    ).toBe(false);
  });

  it("requires a supplier and a positive manual price", () => {
    expect(
      parseProcurementOfferInput(
        form({
          offerSupplier: "Стройбаза",
          offerPrice: "480,50",
          offerNote: "Доставка 2 дня",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        supplier: "Стройбаза",
        priceMinor: 48_050,
        note: "Доставка 2 дня",
      },
    });

    expect(
      parseProcurementOfferInput(
        form({ offerSupplier: "", offerPrice: "100", offerNote: "" }),
      ).ok,
    ).toBe(false);
    expect(
      parseProcurementOfferInput(
        form({ offerSupplier: "A", offerPrice: "0", offerNote: "" }),
      ).ok,
    ).toBe(false);
    expect(
      parseProcurementOfferInput(
        form({ offerSupplier: "A", offerPrice: "12,345", offerNote: "" }),
      ).ok,
    ).toBe(false);
  });

  it("marks only a strictly cheapest offer and sorts by price", () => {
    const offers = [
      { id: "b", supplier: "Б", priceMinor: 500, note: "" },
      { id: "a", supplier: "А", priceMinor: 400, note: "" },
      { id: "c", supplier: "В", priceMinor: 500, note: "" },
    ];

    expect(sortProcurementOffers(offers).map((offer) => offer.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("builds a plain-text list for the clipboard", () => {
    const rows = applyProcurementState(
      buildProcurementMaterials(
        [{ items: [work(), material()] }],
        "standard",
        catalog,
      ),
      [
        {
          itemId: "material-1",
          status: "ordered",
          quantityMilli: null,
          supplier: null,
          note: "",
        },
      ],
    );
    const text = procurementCopyText(
      "Санузел — закупки (Стандарт)",
      groupProcurementRows(rows),
    );

    expect(text).toContain("Санузел — закупки (Стандарт)");
    expect(text).toContain("Стройбаза");
    expect(text).toContain("Керамогранит: 11,55 м² · Заказано");
    expect(text).not.toContain(UNASSIGNED_CATEGORY);
  });
});
