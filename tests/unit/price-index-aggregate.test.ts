import { describe, expect, it } from "vitest";
import fc from "fast-check";

import {
  aggregatePriceObservations,
  isPriceIndexPublished,
  median,
  percentile,
  PRICE_INDEX_MIN_OWNERS,
  PRICE_INDEX_MIN_SAMPLES,
  toPublicPriceGroup,
  type PriceObservation,
} from "../../app/lib/price-index/aggregate";
import { findRegion, REGIONS } from "../../app/lib/price-index/regions";
import { categorySlug } from "../../app/lib/price-index/slug";

function observation(
  overrides: Partial<PriceObservation> = {},
): PriceObservation {
  return {
    region: "moskva",
    category: "Плитка",
    unit: "м²",
    priceMinor: 120_000,
    ownerId: "owner-a",
    ...overrides,
  };
}

/** Ten observations from three owners: the smallest publishable sample. */
function publishable(
  prices = [
    100_000, 110_000, 120_000, 130_000, 140_000, 150_000, 160_000, 170_000,
    180_000, 190_000,
  ],
) {
  return prices.map((priceMinor, index) =>
    observation({
      priceMinor,
      ownerId: `owner-${index % 3}`,
    }),
  );
}

describe("percentiles", () => {
  it("returns the middle value for an odd sample", () => {
    expect(median([300, 100, 200])).toBe(200);
  });

  it("averages the two middle values for an even sample, half up", () => {
    expect(median([100, 200, 301, 400])).toBe(251);
    expect(median([100, 200, 300, 400])).toBe(250);
  });

  it("returns an observed price at the nearest rank", () => {
    expect(percentile([100, 200, 300, 400], 25)).toBe(100);
    expect(percentile([100, 200, 300, 400], 75)).toBe(300);
    expect(percentile([100, 200, 300, 400], 0)).toBe(100);
    expect(percentile([100, 200, 300, 400], 100)).toBe(400);
  });

  it("has no answer for an empty sample", () => {
    expect(percentile([], 50)).toBeNull();
  });
});

describe("aggregation", () => {
  it("groups by region, category and unit and computes the publishable figures", () => {
    const groups = aggregatePriceObservations(publishable());

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      region: "moskva",
      categorySlug: "plitka",
      categoryLabel: "Плитка",
      unit: "м²",
      unitKey: "м2",
      sampleCount: 10,
      ownerCount: 3,
      medianMinor: 145_000,
      p25Minor: 120_000,
      p75Minor: 170_000,
    });
    expect(isPriceIndexPublished(groups[0]!)).toBe(true);
  });

  it("treats category and unit case and spacing as the same group", () => {
    const groups = aggregatePriceObservations([
      ...publishable().map((row) => ({ ...row, category: " ПЛИТКА " })),
      ...publishable().map((row) => ({ ...row, unit: "М2" })),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.sampleCount).toBe(20);
    expect(groups[0]?.unitKey).toBe("м2");
  });

  it("keeps regions apart", () => {
    const groups = aggregatePriceObservations([
      ...publishable(),
      ...publishable().map((row) => ({ ...row, region: "tatarstan" })),
    ]);

    expect(groups.map((group) => group.region)).toEqual([
      "moskva",
      "tatarstan",
    ]);
  });

  it("needs ten observations before a figure is published", () => {
    const nine = aggregatePriceObservations(publishable().slice(0, 9));
    const ten = aggregatePriceObservations(publishable());

    expect(nine[0]?.sampleCount).toBe(9);
    expect(isPriceIndexPublished(nine[0]!)).toBe(false);
    expect(isPriceIndexPublished(ten[0]!)).toBe(true);
    expect(PRICE_INDEX_MIN_SAMPLES).toBe(10);
  });

  it("needs observations from several contractors, not only one catalogue", () => {
    const oneOwner = publishable().map((row) => ({
      ...row,
      ownerId: "owner-a",
    }));

    expect(
      isPriceIndexPublished(aggregatePriceObservations(oneOwner)[0]!),
    ).toBe(false);
    expect(PRICE_INDEX_MIN_OWNERS).toBe(3);
  });

  it("ignores observations that cannot be anonymised or priced", () => {
    const groups = aggregatePriceObservations([
      ...publishable(),
      observation({ category: "   " }),
      observation({ unit: "" }),
      observation({ priceMinor: 0 }),
      observation({ priceMinor: -100 }),
      observation({ priceMinor: 1.5 }),
      observation({ ownerId: "" }),
      observation({ region: "  " }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.sampleCount).toBe(10);
  });

  it("strips every figure from a group that has not reached the threshold", () => {
    const [group] = aggregatePriceObservations(publishable().slice(0, 4));
    const view = toPublicPriceGroup(group!);

    expect(view).toMatchObject({
      published: false,
      region: "moskva",
      categorySlug: "plitka",
      categoryLabel: "Плитка",
      unit: "м²",
    });
    expect(view).not.toHaveProperty("medianMinor");
    expect(view).not.toHaveProperty("p25Minor");
    expect(view).not.toHaveProperty("p75Minor");
    expect(view).not.toHaveProperty("sampleCount");
    expect(JSON.stringify(view)).not.toContain("owner");
  });

  it("publishes only the aggregate, never the raw observations", () => {
    const [group] = aggregatePriceObservations(publishable());
    const view = toPublicPriceGroup(group!);

    expect(view).toMatchObject({
      published: true,
      sampleCount: 10,
      medianMinor: 145_000,
    });
    expect(JSON.stringify(view)).not.toContain("owner");
    expect(JSON.stringify(view)).not.toContain("100000");
  });

  it("is independent of observation order", () => {
    const observations = publishable();
    const baseline = aggregatePriceObservations(observations)[0]!;
    let calls = 0;

    fc.assert(
      fc.property(
        fc.shuffledSubarray(observations, { minLength: 10 }),
        (rows) => {
          const shuffled = aggregatePriceObservations(rows)[0]!;

          calls += 1;

          return (
            baseline.medianMinor === shuffled.medianMinor &&
            baseline.sampleCount === shuffled.sampleCount
          );
        },
      ),
    );
    expect(calls).toBeGreaterThan(0);
    expect(baseline.sampleCount).toBe(10);
  });

  it("always keeps the median inside the sampled range", () => {
    expect(percentile([], 50)).toBeNull();

    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 100_000_000 }), {
          minLength: 1,
          maxLength: 50,
        }),
        (values) => {
          const result = median(values);

          return (
            result !== null &&
            result >= Math.min(...values) &&
            result <= Math.max(...values)
          );
        },
      ),
    );
  });
});

describe("category slugs", () => {
  it("transliterates Russian categories for a readable URL", () => {
    expect(categorySlug("Плитка")).toBe("plitka");
    expect(categorySlug("Стяжка пола")).toBe("styazhka-pola");
    expect(categorySlug("Монтаж / демонтаж")).toBe("montazh-demontazh");
  });

  it("has a stable fallback for a category with no letters", () => {
    expect(categorySlug("   ")).toBe("kategoriya");
    expect(categorySlug("***")).toBe("kategoriya");
  });
});

describe("regions", () => {
  it("resolves a federal subject by its URL code", () => {
    expect(findRegion("moskva")?.name).toBe("Москва");
    expect(findRegion("sankt-peterburg")?.name).toBe("Санкт-Петербург");
    expect(findRegion("atlantis")).toBeNull();
  });

  it("has unique codes and non-empty names", () => {
    const codes = REGIONS.map((region) => region.code);

    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.length).toBeGreaterThanOrEqual(80);
    expect(REGIONS.every((region) => region.name.trim().length > 0)).toBe(true);
  });
});
