import { describe, expect, it } from "vitest";
import fc from "fast-check";

import {
  actDocumentTotalMinor,
  buildActDocumentLines,
  buildActSnapshot,
  closedQuantities,
  computeActProgress,
  computeActTotals,
  findDuplicateAct,
  formatActNumber,
  nextActSequence,
  parseActIssueInput,
  parseActSnapshot,
  type ActDocumentSource,
} from "../../app/lib/acts/act";
import { computeEstimateDocument } from "../../app/lib/estimates/totals";

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

function source(
  items: Array<{ id: string; quantityMilli: number; unitPriceMinor: number }>,
  adjustment: ActDocumentSource["adjustment"] = {
    kind: "none",
    basisPoints: 0,
  },
): ActDocumentSource {
  return {
    adjustment,
    activeVariant: "standard",
    sections: [
      {
        title: "Работы",
        items: items.map((item) => ({
          ...item,
          name: "Позиция " + item.id,
          unit: "м²",
          clientVisible: true,
          kind: "work",
          variantGroup: null,
        })),
      },
    ],
  };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

describe("act arithmetic", () => {
  it("sums rounded line amounts and applies the adjustment once", () => {
    const totals = computeActTotals(
      [
        {
          lineId: "a",
          quantityMilli: 2_500,
          unitPriceMinor: 100_000,
          amountMinor: 250_000,
        },
        {
          lineId: "b",
          quantityMilli: 1_000,
          unitPriceMinor: 33_333,
          amountMinor: 33_333,
        },
      ],
      { kind: "discount", basisPoints: 1_000 },
    );

    expect(totals).toEqual({
      subtotalMinor: 283_333,
      adjustmentMinor: -28_333,
      totalMinor: 255_000,
    });
  });

  it("a full act equals the document total to the kopeck", () => {
    const document = source(
      [
        { id: "a", quantityMilli: 12_500, unitPriceMinor: 99_990 },
        { id: "b", quantityMilli: 3_333, unitPriceMinor: 77_777 },
      ],
      { kind: "discount", basisPoints: 1_250 },
    );
    const lines = buildActDocumentLines(document);
    const documentTotal = actDocumentTotalMinor(document, lines);
    const expected = computeEstimateDocument(
      [
        {
          items: lines.map((line) => ({
            quantityMilli: line.plannedQuantityMilli,
            unitPriceMinor: line.unitPriceMinor,
          })),
        },
      ],
      document.adjustment,
    ).totalMinor;

    expect(documentTotal).toBe(expected);
    expect(
      computeActTotals(
        lines.map((line) => ({
          lineId: line.lineId,
          quantityMilli: line.plannedQuantityMilli,
          unitPriceMinor: line.unitPriceMinor,
          amountMinor: line.plannedAmountMinor,
        })),
        document.adjustment,
      ).totalMinor,
    ).toBe(expected);
  });

  it("counts progress by billed money and closes exactly at 100%", () => {
    const document = source([
      { id: "a", quantityMilli: 10_000, unitPriceMinor: 100_000 },
    ]);
    const partial = computeActProgress(document, [
      {
        lines: [{ lineId: "a", quantityMilli: 2_500 }],
        totals: { totalMinor: 250_000 },
      },
      {
        lines: [{ lineId: "a", quantityMilli: 2_500 }],
        totals: { totalMinor: 250_000 },
      },
    ]);

    expect(partial.percentBasisPoints).toBe(5_000);
    expect(partial.complete).toBe(false);
    expect(partial.lines[0]).toMatchObject({
      closedQuantityMilli: 5_000,
      remainingQuantityMilli: 5_000,
      percentBasisPoints: 5_000,
    });

    const closed = computeActProgress(document, [
      {
        lines: [{ lineId: "a", quantityMilli: 10_000 }],
        totals: { totalMinor: 1_000_000 },
      },
    ]);

    expect(closed.percentBasisPoints).toBe(10_000);
    expect(closed.complete).toBe(true);
  });

  it("shows 100% even when partial acts rounded a kopeck away", () => {
    const document = source(
      [
        { id: "a", quantityMilli: 1_000, unitPriceMinor: 50_001 },
        { id: "b", quantityMilli: 1_000, unitPriceMinor: 50_001 },
      ],
      { kind: "discount", basisPoints: 5_000 },
    );
    const progress = computeActProgress(document, [
      {
        lines: [{ lineId: "a", quantityMilli: 1_000 }],
        totals: { totalMinor: 25_000 },
      },
      {
        lines: [{ lineId: "b", quantityMilli: 1_000 }],
        totals: { totalMinor: 25_000 },
      },
    ]);

    expect(progress.closedTotalMinor).toBe(50_000);
    // The two partial acts round one kopeck below the single document total.
    expect(progress.documentTotalMinor).toBe(50_001);
    expect(progress.percentBasisPoints).toBe(10_000);
    expect(progress.complete).toBe(true);
  });

  it("never exceeds 100% and stops at the planned volume", () => {
    const document = source([
      { id: "a", quantityMilli: 1_000, unitPriceMinor: 100_000 },
    ]);
    const progress = computeActProgress(document, [
      {
        lines: [{ lineId: "a", quantityMilli: 5_000 }],
        totals: { totalMinor: 500_000 },
      },
    ]);

    expect(progress.lines[0]?.closedQuantityMilli).toBe(1_000);
    expect(progress.lines[0]?.remainingQuantityMilli).toBe(0);
    expect(progress.percentBasisPoints).toBe(10_000);
  });

  it("keeps kopecks exact for any line set and adjustment", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.string({ minLength: 1, maxLength: 4 }),
            quantityMilli: fc.integer({ min: 0, max: 1_000_000 }),
            unitPriceMinor: fc.integer({ min: 0, max: 10_000_000 }),
          }),
          { maxLength: 6 },
        ),
        fc.constantFrom<"none" | "discount" | "markup">(
          "none",
          "discount",
          "markup",
        ),
        fc.integer({ min: 0, max: 1_000 }),
        (items, kind, basisPoints) => {
          const unique = new Map(items.map((item) => [item.id, item]));
          const document = source(
            [...unique.values()],
            kind === "none" ? { kind, basisPoints: 0 } : { kind, basisPoints },
          );
          const lines = buildActDocumentLines(document);
          const totals = computeActTotals(
            lines.map((line) => ({
              lineId: line.lineId,
              quantityMilli: line.plannedQuantityMilli,
              unitPriceMinor: line.unitPriceMinor,
              amountMinor: line.plannedAmountMinor,
            })),
            document.adjustment,
          );

          expect(totals.totalMinor).toBe(
            actDocumentTotalMinor(document, lines),
          );
          expect(totals.subtotalMinor).toBe(
            lines.reduce((sum, line) => sum + line.plannedAmountMinor, 0),
          );
          expect(totals.totalMinor).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("act input and numbering", () => {
  it("reads one fact quantity per selected line", () => {
    const parsed = parseActIssueInput(
      form({
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        confirmDuplicate: "1",
        "line.a": "2,5",
        "line.b": "0",
        "line.c": "",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        periodStart: day("2026-12-01"),
        periodEnd: day("2026-12-15"),
        confirmDuplicate: true,
        lines: [{ lineId: "a", quantityMilli: 2_500 }],
      },
    });
  });

  it("rejects a reversed period and an empty set of volumes", () => {
    expect(
      parseActIssueInput(
        form({
          periodStart: "2026-12-15",
          periodEnd: "2026-12-01",
          "line.a": "1",
        }),
      ),
    ).toMatchObject({ ok: false });

    expect(
      parseActIssueInput(
        form({ periodStart: "2026-12-01", periodEnd: "2026-12-15" }),
      ),
    ).toMatchObject({ ok: false });
  });

  it("numbers sequentially per owner year", () => {
    expect(formatActNumber(1, day("2026-12-03"))).toBe("АКТ-2026-0001");
    expect(formatActNumber(12, day("2027-01-01"))).toBe("АКТ-2027-0012");
    expect(
      nextActSequence(
        ["АКТ-2026-0001", "АКТ-2026-0007", "АКТ-2027-0009"],
        day("2026-12-03"),
      ),
    ).toBe(8);
    expect(nextActSequence([], day("2026-12-03"))).toBe(1);
  });
});

describe("duplicates and snapshots", () => {
  it("finds only the act with exactly the same period", () => {
    const acts = [
      {
        number: "АКТ-2026-0001",
        periodStart: day("2026-12-01"),
        periodEnd: day("2026-12-15"),
      },
      {
        number: "АКТ-2026-0002",
        periodStart: day("2026-12-01"),
        periodEnd: day("2026-12-31"),
      },
    ];

    expect(
      findDuplicateAct(acts, day("2026-12-01"), day("2026-12-15"))?.number,
    ).toBe("АКТ-2026-0001");
    expect(
      findDuplicateAct(acts, day("2026-12-02"), day("2026-12-15")),
    ).toBeNull();
    expect(
      findDuplicateAct(acts, day("2026-12-01"), day("2026-12-20")),
    ).toBeNull();
  });

  it("sums closed quantities by line", () => {
    const closed = closedQuantities([
      { lines: [{ lineId: "a", quantityMilli: 1_000 }] },
      {
        lines: [
          { lineId: "a", quantityMilli: 2_000 },
          { lineId: "b", quantityMilli: 500 },
        ],
      },
    ]);

    expect(closed.get("a")).toBe(3_000);
    expect(closed.get("b")).toBe(500);
    expect(closed.get("c")).toBeUndefined();
  });

  it("copies the document into a self-contained snapshot", () => {
    const document = source([
      { id: "a", quantityMilli: 4_000, unitPriceMinor: 100_000 },
    ]);
    const snapshot = buildActSnapshot({
      source: document,
      document: {
        title: "Ремонт кухни",
        number: "12/2026",
        documentDate: day("2026-12-01"),
        validUntil: null,
        clientName: "Иван Петров",
        clientPhone: "+7 900 111-22-33",
        objectName: "Квартира",
        address: "ул. Ленина, 1",
        note: null,
        createdAt: day("2026-12-01"),
        adjustment: document.adjustment,
        activeVariant: "standard",
        sections: document.sections.map((section) => ({
          title: section.title,
          items: section.items,
        })),
      },
      profile: null,
      revisionNumber: 3,
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-15"),
      lines: [
        {
          lineId: "a",
          sectionTitle: "Работы",
          name: "Позиция a",
          unit: "м²",
          plannedQuantityMilli: 4_000,
          quantityMilli: 2_000,
          unitPriceMinor: 100_000,
          amountMinor: 200_000,
        },
      ],
      totals: {
        subtotalMinor: 200_000,
        adjustmentMinor: 0,
        totalMinor: 200_000,
      },
      documentTotalMinor: 400_000,
      percentBasisPoints: 5_000,
    });
    const parsed = parseActSnapshot(JSON.stringify(snapshot));

    expect(parsed).toMatchObject({
      basis: { title: "Ремонт кухни", revisionNumber: 3 },
      buyer: { name: "Иван Петров" },
      lines: [{ lineId: "a", quantityMilli: 2_000 }],
      totals: { totalMinor: 200_000, percentBasisPoints: 5_000 },
    });
    expect(parseActSnapshot("not json")).toBeNull();
  });
});
