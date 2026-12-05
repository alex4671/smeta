import { describe, expect, it } from "vitest";

import type { Guide, GuideSection } from "../../app/content/guides/types";

/**
 * The smeta-na-* family is written from one template: a work page carries the
 * same sections, the same numbered-errors block, a five-column example with an
 * "Итого" row and the price disclaimer. New pages are copied from it, so the
 * template is a contract, not a style preference.
 *
 * The modules are discovered with `import.meta.glob` rather than read from
 * `WORK_GUIDES`: a page that was written but not registered still has to meet
 * the contract before it ships.
 */
const modules = import.meta.glob("../../app/content/guides/smeta-na-*.ts", {
  eager: true,
}) as Record<string, Record<string, unknown>>;

function isGuide(value: unknown): value is Guide {
  const candidate = value as Guide | null;

  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof candidate.slug === "string" &&
    Array.isArray(candidate.sections)
  );
}

const entries = Object.entries(modules).map(([file, module]) => ({
  file,
  guides: Object.values(module).filter(isGuide),
}));

const family = entries.flatMap(({ file, guides }) =>
  guides.map((guide) => ({ file, guide })),
);

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function onlySection(
  guide: Guide,
  pattern: RegExp,
  label: string,
): GuideSection {
  const matches = guide.sections.filter((section) =>
    pattern.test(section.heading),
  );

  assert(matches.length === 1, guide.slug + ": expected one " + label);

  return matches[0];
}

function toNumber(text: string): number {
  const value = Number(text.replace(/\s/g, "").replace(",", "."));

  assert(Number.isFinite(value), '"' + text + '" must be a number');

  return value;
}

describe("smeta-na-* guide family", () => {
  it("discovers every work guide module, registered or not", () => {
    assert(
      entries.every(({ guides }) => guides.length === 1),
      entries
        .filter(({ guides }) => guides.length !== 1)
        .map(({ file }) => file + " must export exactly one Guide")
        .join("; "),
    );

    expect(family.length).toBeGreaterThanOrEqual(10);
    expect(new Set(family.map((entry) => entry.guide.slug)).size).toBe(
      family.length,
    );
  });

  for (const { file, guide } of family) {
    it(guide.slug + ": fits the shipped template", () => {
      expect(file.endsWith("/" + guide.slug + ".ts")).toBe(true);
      expect(guide.sections.length).toBeGreaterThanOrEqual(6);
      expect(guide.sections.length).toBeLessThanOrEqual(7);

      const errors = onlySection(guide, /ошиб/i, "numbered-errors section");

      expect(errors.bullets?.length ?? 0).toBeGreaterThanOrEqual(6);
      expect(errors.bullets?.length ?? 0).toBeLessThanOrEqual(7);

      for (const [index, bullet] of (errors.bullets ?? []).entries()) {
        expect(bullet).toMatch(new RegExp("^" + (index + 1) + "\\.\\s"));
        expect(bullet.replace(/^\d+\.\s*/, "").length).toBeGreaterThan(20);
      }

      const checklist = onlySection(guide, /^Чек-лист/i, "checklist section");

      expect(checklist.bullets?.length ?? 0).toBeGreaterThanOrEqual(8);
      expect(checklist.bullets?.length ?? 0).toBeLessThanOrEqual(9);
      expect(
        (checklist.bullets ?? []).every((item) => item.trim().length > 10),
      ).toBe(true);

      expect(
        guide.sections.flatMap((section) => section.table ?? []),
      ).toHaveLength(1);

      const example = onlySection(guide, /пример/i, "example section");
      const table = example.table;

      expect(table?.headers).toHaveLength(5);

      const headers = table?.headers ?? [];
      const rows = table?.rows ?? [];

      expect(rows.length).toBeGreaterThanOrEqual(4);

      for (const row of rows) expect(row).toHaveLength(headers.length);

      const totalRow = rows.at(-1) ?? [];
      const dataRows = rows.slice(0, -1);

      expect(totalRow[0]?.trim().toLowerCase()).toBe("итого");
      expect(totalRow.slice(1, 4).every((cell) => cell.trim() === "")).toBe(
        true,
      );

      let computed = 0;

      for (const [name, unit, quantity, price, sum] of dataRows) {
        expect(name?.trim()).not.toBe("");
        expect(unit?.trim()).not.toBe("");

        const quantityValue = toNumber(quantity ?? "");
        const priceValue = toNumber(price ?? "");
        const sumValue = toNumber(sum ?? "");

        expect(quantityValue).toBeGreaterThan(0);
        expect(priceValue).toBeGreaterThan(0);
        expect(quantityValue * priceValue).toBeCloseTo(sumValue, 2);

        computed += sumValue;
      }

      expect(computed).toBeCloseTo(toNumber(totalRow[4] ?? ""), 2);

      expect(example.callout?.tone).toBe("warning");
      expect(example.callout?.title).toBe("Пример, подставьте свои цены");
      expect(example.callout?.text.length ?? 0).toBeGreaterThan(80);

      expect(guide.faq).toHaveLength(5);
    });
  }
});
