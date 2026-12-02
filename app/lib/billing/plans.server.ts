/**
 * The server-owned plan catalogue and the money/period arithmetic around it.
 *
 * Amounts are integers in minor units everywhere. The provider's decimal
 * string is produced only by `formatAmountMinor`, and display formatting
 * (`formatRub`) is deterministic so a test and a page agree byte for byte.
 * A client names a plan; it never supplies a price.
 */

export type BillingInterval = "month" | "year";

export type PlanId =
  | "pro-monthly"
  | "pro-annual"
  | "business-monthly"
  | "business-annual";

export type Plan = {
  id: PlanId;
  name: string;
  /** Price in integer minor units (kopeck for RUB). */
  amountMinor: number;
  currency: "RUB";
  interval: BillingInterval;
  intervalMonths: number;
  /** Annual plans are on by default; BILLING_ANNUAL_ENABLED=false hides them. */
  annual: boolean;
};

/**
 * Annual prices are twelve monthly payments less 15%:
 * 990 x 12 x 0.85 = 10 098, and 9 900 x 12 x 0.85 = 100 980.
 */
const PRO_MONTHLY: Plan = {
  id: "pro-monthly",
  name: "Про",
  amountMinor: 99_000,
  currency: "RUB",
  interval: "month",
  intervalMonths: 1,
  annual: false,
};

const PRO_ANNUAL: Plan = {
  id: "pro-annual",
  name: "Про",
  amountMinor: 1_009_800,
  currency: "RUB",
  interval: "year",
  intervalMonths: 12,
  annual: true,
};

const BUSINESS_MONTHLY: Plan = {
  id: "business-monthly",
  name: "Бизнес",
  amountMinor: 990_000,
  currency: "RUB",
  interval: "month",
  intervalMonths: 1,
  annual: false,
};

const BUSINESS_ANNUAL: Plan = {
  id: "business-annual",
  name: "Бизнес",
  amountMinor: 10_098_000,
  currency: "RUB",
  interval: "year",
  intervalMonths: 12,
  annual: true,
};

const PLANS: Record<PlanId, Plan> = {
  "pro-monthly": PRO_MONTHLY,
  "pro-annual": PRO_ANNUAL,
  "business-monthly": BUSINESS_MONTHLY,
  "business-annual": BUSINESS_ANNUAL,
};

export function getPlan(id: string | null | undefined): Plan | null {
  if (!id) return null;

  return Object.hasOwn(PLANS, id) ? PLANS[id as PlanId] : null;
}

/** The plans that may be offered right now. Annual is on unless switched off. */
export function listPlans({
  annualEnabled,
}: {
  annualEnabled: boolean;
}): Plan[] {
  return Object.values(PLANS).filter((plan) => !plan.annual || annualEnabled);
}

/**
 * Resolve the plan a charge was created for from the frozen amount. The
 * checkout stores the catalogue price on the pending payment; activation uses
 * it to apply the plan terms only once the payment actually succeeds. The
 * catalogue prices are unique per currency, so a match is unambiguous.
 */
export function planForAmount(
  amountMinor: number,
  currency: string,
): Plan | null {
  const normalised = currency.toUpperCase();

  return (
    Object.values(PLANS).find(
      (plan) =>
        plan.amountMinor === amountMinor &&
        plan.currency.toUpperCase() === normalised,
    ) ?? null
  );
}

/** Whether this plan may be sold under the current switches. */
export function isPlanEnabled(
  plan: Plan,
  { annualEnabled }: { annualEnabled: boolean },
): boolean {
  return !plan.annual || annualEnabled;
}

/**
 * The provider's decimal string for an integer amount: 49000 -> "490.00".
 * The sign is preserved for refund arithmetic, though prices are positive.
 */
export function formatAmountMinor(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error("Amount must be an integer number of minor units.");
  }

  const sign = amountMinor < 0 ? "-" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100);
  const minor = absolute % 100;

  return `${sign}${major}.${minor.toString().padStart(2, "0")}`;
}

/**
 * Parse a provider decimal string into minor units without going through a
 * float. Returns null for anything that is not a plain decimal with at most
 * two fractional digits.
 */
export function parseAmountMinor(value: unknown): number | null {
  if (typeof value !== "string") return null;

  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;

  const [, sign, major, fraction = ""] = match;
  const amount = Number(major) * 100 + Number(fraction.padEnd(2, "0"));

  if (!Number.isSafeInteger(amount)) return null;

  return sign === "-" ? -amount : amount;
}

/**
 * Deterministic ruble display, no locale data: 99000 -> "990 ₽",
 * 99050 -> "990,50 ₽", 990000 -> "9 900 ₽". Thousands are grouped with a
 * plain space so the value is stable across ICU versions and test runners.
 */
export function formatRub(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error("Amount must be an integer number of minor units.");
  }

  const sign = amountMinor < 0 ? "−" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const minor = absolute % 100;

  return minor === 0
    ? `${sign}${major} ₽`
    : `${sign}${major},${minor.toString().padStart(2, "0")} ₽`;
}

/** "1 месяц" / "12 месяцев", for the page that cannot import this module. */
export function formatInterval(plan: Plan): string {
  return `${plan.intervalMonths} ${monthWord(plan.intervalMonths)}`;
}

/** Russian plural for whole months: 1 месяц, 3 месяца, 12 месяцев. */
export function monthWord(months: number): string {
  const mod10 = months % 10;
  const mod100 = months % 100;

  if (mod10 === 1 && mod100 !== 11) return "месяц";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return "месяца";
  }

  return "месяцев";
}

/**
 * The serialisable offer list a loader hands to the page. Prices and labels
 * are formatted here, on the server, so the component never imports a
 * server-only module or recomputes money. Annual is present unless its switch
 * is off.
 */
export type PlanOffer = {
  planId: PlanId;
  name: string;
  amountMinor: number;
  currency: string;
  interval: BillingInterval;
  intervalMonths: number;
  priceLabel: string;
  intervalLabel: string;
};

export function planOffers({
  annualEnabled,
}: {
  annualEnabled: boolean;
}): PlanOffer[] {
  return listPlans({ annualEnabled }).map((plan) => ({
    planId: plan.id,
    name: plan.name,
    amountMinor: plan.amountMinor,
    currency: plan.currency,
    interval: plan.interval,
    intervalMonths: plan.intervalMonths,
    priceLabel: formatRub(plan.amountMinor),
    intervalLabel: formatInterval(plan),
  }));
}

/**
 * Add whole months in UTC, clamping the day of month. Jan 31 + 1 month is
 * Feb 28 (or 29), never March 3: a period end must stay inside the target
 * month. The time of day is preserved.
 */
export function addMonthsClamped(date: Date, months: number): Date {
  if (!Number.isInteger(months)) {
    throw new Error("Months must be an integer.");
  }

  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();

  const target = new Date(
    Date.UTC(
      year,
      month + months,
      1,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );

  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();

  target.setUTCDate(Math.min(day, lastDay));

  return target;
}

export type ProRataRefundInput = {
  amountMinor: number;
  periodStart: Date;
  periodEnd: Date;
  /** The instant access is stopped. */
  at: Date;
};

/**
 * The unused fraction of a paid period, rounded down to the kopeck so a
 * refund can never exceed what was paid. Before the period starts the whole
 * amount is unused; at or after the end, nothing is.
 */
export function calculateProRataRefund({
  amountMinor,
  periodStart,
  periodEnd,
  at,
}: ProRataRefundInput): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return 0;

  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0) return 0;

  const remaining = periodEnd.getTime() - at.getTime();
  if (remaining <= 0) return 0;
  if (remaining >= total) return amountMinor;

  return Math.floor((amountMinor * remaining) / total);
}
