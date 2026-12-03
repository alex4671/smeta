/**
 * The pure rules of the regional price index.
 *
 * An observation is one anonymised price: the region of its owner, the price
 * item's category and unit, the client-facing price, and an opaque owner id
 * that is used only to count distinct contractors. The id never leaves this
 * module — the published shape has no owner and no raw price.
 *
 * A group is published only when it has enough observations *and* enough
 * distinct owners. The second rule stops one contractor's catalogue from
 * becoming "the regional market"; the first is the k-anonymity threshold the
 * ticket asks for. Groups below either limit are still counted (so a page can
 * say «мало данных») but the public projection carries no figure.
 */

import { sortedBy } from "../utils/sort";
import { categorySlug } from "./slug";

export type PriceObservation = {
  region: string;
  category: string;
  unit: string;
  /** Integer kopeck: the price shown to the customer, never the cost. */
  priceMinor: number;
  /** Only counted, never stored or published. */
  ownerId: string;
};

export type PriceIndexGroup = {
  region: string;
  categorySlug: string;
  categoryLabel: string;
  unit: string;
  /** Case- and superscript-insensitive key the group is built on. */
  unitKey: string;
  sampleCount: number;
  ownerCount: number;
  medianMinor: number;
  p25Minor: number;
  p75Minor: number;
};

export type PublicPriceGroup =
  | {
      published: true;
      region: string;
      categorySlug: string;
      categoryLabel: string;
      unit: string;
      sampleCount: number;
      medianMinor: number;
      p25Minor: number;
      p75Minor: number;
    }
  | {
      published: false;
      region: string;
      categorySlug: string;
      categoryLabel: string;
      unit: string;
    };

/** Ten observations is the k-anonymity floor from the ticket. */
export const PRICE_INDEX_MIN_SAMPLES = 10;

/**
 * A single owner may not supply the whole sample. Three is deliberately low:
 * the product is young, and ten observations from three contractors is still
 * a market signal rather than one catalogue.
 */
export const PRICE_INDEX_MIN_OWNERS = 3;

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function casefold(value: string): string {
  return collapse(value).toLocaleLowerCase("ru-RU");
}

/**
 * «м²» and «м2» are the same unit typed two ways. Normalising the superscript
 * keeps them in one sample instead of two thin ones; the displayed label is
 * still whatever the contractors actually typed.
 */
function normalizeUnit(value: string): string {
  return casefold(value).replace(/²/g, "2").replace(/³/g, "3");
}

function isValidObservation(observation: PriceObservation): boolean {
  return (
    collapse(observation.region).length > 0 &&
    collapse(observation.category).length > 0 &&
    collapse(observation.unit).length > 0 &&
    collapse(observation.ownerId).length > 0 &&
    Number.isSafeInteger(observation.priceMinor) &&
    observation.priceMinor > 0
  );
}

/**
 * The value at the nearest rank: 25% of ten observations is rank three, not a
 * price interpolated between two real ones. The median is the one exception:
 * for an even sample it is the rounded average of the two middle prices.
 */
export function percentile(
  values: readonly number[],
  percent: number,
): number | null {
  if (values.length === 0) return null;

  const sorted = sortedBy([...values], (left, right) => left - right);
  const clamped = Math.min(100, Math.max(0, percent));
  const rank = Math.ceil((clamped / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));

  return sorted[index] ?? null;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;

  const sorted = sortedBy([...values], (left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 1) return sorted[middle] ?? null;

  const lower = sorted[middle - 1] ?? null;
  const upper = sorted[middle] ?? null;

  if (lower === null || upper === null) return null;

  return Math.round((lower + upper) / 2);
}

/** The most frequent spelling wins; ties are broken alphabetically. */
function mostFrequent(values: readonly string[]): string {
  const counts = new Map<string, number>();

  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  let winner = "";
  let winnerCount = -1;

  for (const [value, count] of counts) {
    if (
      count > winnerCount ||
      (count === winnerCount && value.localeCompare(winner, "ru") < 0)
    ) {
      winner = value;
      winnerCount = count;
    }
  }

  return winner;
}

/**
 * Build one group per region + category slug + unit. Invalid observations are
 * dropped, never counted. The result is sorted so a rebuild writes the same
 * rows in the same order every time.
 */
export function aggregatePriceObservations(
  observations: readonly PriceObservation[],
): PriceIndexGroup[] {
  const groups = new Map<
    string,
    {
      region: string;
      categorySlug: string;
      unitKey: string;
      categoryLabels: string[];
      unitLabels: string[];
      prices: number[];
      owners: Set<string>;
    }
  >();

  for (const observation of observations) {
    if (!isValidObservation(observation)) continue;

    const region = collapse(observation.region).toLocaleLowerCase("ru-RU");
    const category = collapse(observation.category);
    const slug = categorySlug(category);
    const unit = collapse(observation.unit);
    const unitKey = normalizeUnit(unit);
    const key = region + "\u0000" + slug + "\u0000" + unitKey;

    const group = groups.get(key) ?? {
      region,
      categorySlug: slug,
      unitKey,
      categoryLabels: [],
      unitLabels: [],
      prices: [],
      owners: new Set<string>(),
    };

    group.categoryLabels.push(category);
    group.unitLabels.push(unit);
    group.prices.push(observation.priceMinor);
    group.owners.add(collapse(observation.ownerId));
    groups.set(key, group);
  }

  return sortedBy(
    [...groups.values()].map((group) => ({
      region: group.region,
      categorySlug: group.categorySlug,
      categoryLabel: mostFrequent(group.categoryLabels),
      unit: mostFrequent(group.unitLabels),
      unitKey: group.unitKey,
      sampleCount: group.prices.length,
      ownerCount: group.owners.size,
      medianMinor: median(group.prices) ?? 0,
      p25Minor: percentile(group.prices, 25) ?? 0,
      p75Minor: percentile(group.prices, 75) ?? 0,
    })),
    (left, right) =>
      left.region.localeCompare(right.region) ||
      left.categorySlug.localeCompare(right.categorySlug) ||
      left.unitKey.localeCompare(right.unitKey),
  );
}

export function isPriceIndexPublished(
  group: Pick<PriceIndexGroup, "sampleCount" | "ownerCount">,
): boolean {
  return (
    group.sampleCount >= PRICE_INDEX_MIN_SAMPLES &&
    group.ownerCount >= PRICE_INDEX_MIN_OWNERS
  );
}

/**
 * The only shape a page may receive. A thin group keeps its labels so the
 * page can say «мало данных», but every figure — including the sample size —
 * stays on the server.
 */
export function toPublicPriceGroup(group: PriceIndexGroup): PublicPriceGroup {
  const base = {
    region: group.region,
    categorySlug: group.categorySlug,
    categoryLabel: group.categoryLabel,
    unit: group.unit,
  };

  if (!isPriceIndexPublished(group)) {
    return { published: false, ...base };
  }

  return {
    published: true,
    ...base,
    sampleCount: group.sampleCount,
    medianMinor: group.medianMinor,
    p25Minor: group.p25Minor,
    p75Minor: group.p75Minor,
  };
}
