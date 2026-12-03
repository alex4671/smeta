/**
 * The server-owned plan catalogue and the money/period arithmetic around it.
 *
 * Amounts are integers in minor units everywhere. The provider's decimal
 * string is produced only by `formatAmountMinor`, and display formatting
 * (`formatRub`) is deterministic so a test and a page agree byte for byte.
 * A client names a plan; it never supplies a price.
 *
 * The ladder is Start 690, Pro 1 490, Team 2 990 and Business 6 990 ₽ a month.
 * The legacy identifiers (`pro-*`, `business-*`) keep their names so an
 * existing payment, subscription or refund still resolves; their prices moved
 * with the ladder. The old amounts stay in `LEGACY_AMOUNTS` and resolve to
 * the same plan identifiers with their frozen amount intact, so a 1 990 ₽
 * subscription is reported as 1 990 ₽ and renews at that amount.
 *
 * Annual is twelve monthly payments less 15% through
 * `annualAmountMinor`, never a second hand-written number.
 */

import type { PlanTier } from "./entitlements";
import { formatAmountMinor, formatRub, parseAmountMinor } from "../utils/money";

export { formatAmountMinor, formatRub, parseAmountMinor };

export type BillingInterval = "month" | "year";

export type PaidPlanTier = Exclude<PlanTier, "free">;

export type PlanId =
  | "start-monthly"
  | "start-annual"
  | "pro-monthly"
  | "pro-annual"
  | "team-monthly"
  | "team-annual"
  | "business-monthly"
  | "business-annual";

export type Plan = {
  id: PlanId;
  /** The capability tier, not the plan identifier. */
  tier: PaidPlanTier;
  name: string;
  /** A one-line landing and billing card description. */
  description: string;
  /** The card's selling points. UI copy only; gates use Entitlements. */
  highlights: readonly string[];
  /** Price in integer minor units (kopeck for RUB). */
  amountMinor: number;
  currency: "RUB";
  interval: BillingInterval;
  intervalMonths: number;
  /** Annual plans are on by default; BILLING_ANNUAL_ENABLED=false hides them. */
  annual: boolean;
};

/** Annual keeps the historic formula: twelve months less 15%. */
export const ANNUAL_DISCOUNT_PERCENT = 15;

export function annualAmountMinor(monthlyAmountMinor: number): number {
  if (!Number.isSafeInteger(monthlyAmountMinor) || monthlyAmountMinor <= 0) {
    throw new Error("A monthly amount must be a positive safe integer.");
  }

  return Math.round(
    (monthlyAmountMinor * 12 * (100 - ANNUAL_DISCOUNT_PERCENT)) / 100,
  );
}

const START_MONTHLY: Plan = {
  id: "start-monthly",
  tier: "start",
  name: "Старт",
  description: "Для мастера, который считает и отправляет сметы сам.",
  highlights: [
    "Сметы без ограничения",
    "PDF без подписи сервиса и логотип",
    "Прайс из прошлых позиций",
    "50 ИИ-черновиков в месяц",
  ],
  amountMinor: 69_000,
  currency: "RUB",
  interval: "month",
  intervalMonths: 1,
  annual: false,
};

const START_ANNUAL: Plan = {
  ...START_MONTHLY,
  id: "start-annual",
  amountMinor: annualAmountMinor(START_MONTHLY.amountMinor),
  interval: "year",
  intervalMonths: 12,
  annual: true,
};

const PRO_MONTHLY: Plan = {
  id: "pro-monthly",
  tier: "pro",
  name: "Про",
  description:
    "Для небольшой бригады: варианты, материалы и больше ИИ-черновиков.",
  highlights: [
    "Всё из «Старта»",
    "Варианты бюджета",
    "Материалы, себестоимость и маржа",
    "200 ИИ-черновиков в месяц",
  ],
  amountMinor: 149_000,
  currency: "RUB",
  interval: "month",
  intervalMonths: 1,
  annual: false,
};

const PRO_ANNUAL: Plan = {
  ...PRO_MONTHLY,
  id: "pro-annual",
  amountMinor: annualAmountMinor(PRO_MONTHLY.amountMinor),
  interval: "year",
  intervalMonths: 12,
  annual: true,
};

const TEAM_MONTHLY: Plan = {
  id: "team-monthly",
  tier: "team",
  name: "Бригада",
  description:
    "Для бригады: согласование с заказчиком, график платежей и фотоотчёты.",
  highlights: [
    "Всё из «Про»",
    "Команда и роли: сметчик и прораб",
    "Согласование с заказчиком",
    "График платежей и учёт оплат",
    "Фото, Telegram-уведомления и страница бригады",
    "Акты и онлайн-оплата заказчиком",
  ],
  amountMinor: 299_000,
  currency: "RUB",
  interval: "month",
  intervalMonths: 1,
  annual: false,
};

const TEAM_ANNUAL: Plan = {
  ...TEAM_MONTHLY,
  id: "team-annual",
  amountMinor: annualAmountMinor(TEAM_MONTHLY.amountMinor),
  interval: "year",
  intervalMonths: 12,
  annual: true,
};

const BUSINESS_MONTHLY: Plan = {
  id: "business-monthly",
  tier: "business",
  name: "Бизнес",
  description:
    "Для компании: API, white-label и свой домен. Эти возможности — в разработке.",
  highlights: [
    "Всё из «Бригады»",
    "API и интеграции — скоро",
    "White-label и свой домен — скоро",
    "Команда до двадцати человек — скоро",
  ],
  amountMinor: 699_000,
  currency: "RUB",
  interval: "month",
  intervalMonths: 1,
  annual: false,
};

const BUSINESS_ANNUAL: Plan = {
  ...BUSINESS_MONTHLY,
  id: "business-annual",
  amountMinor: annualAmountMinor(BUSINESS_MONTHLY.amountMinor),
  interval: "year",
  intervalMonths: 12,
  annual: true,
};

const PLANS: Record<PlanId, Plan> = {
  "start-monthly": START_MONTHLY,
  "start-annual": START_ANNUAL,
  "pro-monthly": PRO_MONTHLY,
  "pro-annual": PRO_ANNUAL,
  "team-monthly": TEAM_MONTHLY,
  "team-annual": TEAM_ANNUAL,
  "business-monthly": BUSINESS_MONTHLY,
  "business-annual": BUSINESS_ANNUAL,
};

/**
 * Amounts that can no longer be bought but can still settle. They resolve to
 * the repriced identifier with the amount that was actually charged, so a
 * legacy subscription keeps its frozen price and an old pending payment
 * activates at what the payer saw.
 *
 * Every amount below is unique against the live catalogue. The test
 * `billing-ladder` pins that uniqueness.
 */
const LEGACY_AMOUNTS: ReadonlyArray<{
  amountMinor: number;
  currency: "RUB";
  planId: PlanId;
}> = [
  { amountMinor: 199_000, currency: "RUB", planId: "pro-monthly" },
  { amountMinor: 2_029_800, currency: "RUB", planId: "pro-annual" },
  { amountMinor: 990_000, currency: "RUB", planId: "business-monthly" },
  { amountMinor: 10_098_000, currency: "RUB", planId: "business-annual" },
];

export function getPlan(id: string | null | undefined): Plan | null {
  if (!id) return null;

  return Object.hasOwn(PLANS, id) ? PLANS[id as PlanId] : null;
}

/** The capability tier of a stored identifier, for the entitlement selector. */
export function planTier(id: string | null | undefined): PaidPlanTier | null {
  return getPlan(id)?.tier ?? null;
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
 * it to apply the plan terms only once the payment actually succeeds.
 *
 * A legacy amount returns the current plan identifier with the amount that was
 * charged. Activation and the subscription row therefore keep the frozen
 * price instead of silently re-pricing an old payer.
 */
export function planForAmount(
  amountMinor: number,
  currency: string,
): Plan | null {
  const normalised = currency.toUpperCase();

  const current = Object.values(PLANS).find(
    (plan) =>
      plan.amountMinor === amountMinor &&
      plan.currency.toUpperCase() === normalised,
  );

  if (current) return current;

  const legacy = LEGACY_AMOUNTS.find(
    (entry) =>
      entry.amountMinor === amountMinor &&
      entry.currency.toUpperCase() === normalised,
  );

  if (!legacy) return null;

  return {
    ...PLANS[legacy.planId],
    amountMinor: legacy.amountMinor,
  };
}

/** Whether this plan may be sold under the current switches. */
export function isPlanEnabled(
  plan: Plan,
  { annualEnabled }: { annualEnabled: boolean },
): boolean {
  return !plan.annual || annualEnabled;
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
 * The serialisable offer a loader hands to the page. Prices and labels are
 * formatted here, on the server, so the component never imports a server-only
 * module or recomputes money. Annual is present unless its switch is off.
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

/**
 * One sellable tier with both periods. The billing page and the public price
 * table render four cards from this shape, not one radio per offer.
 */
export type PlanTierOffer = {
  tier: PaidPlanTier;
  name: string;
  description: string;
  highlights: readonly string[];
  monthly: PlanOffer;
  annual: PlanOffer | null;
};

function planOffer(plan: Plan): PlanOffer {
  return {
    planId: plan.id,
    name: plan.name,
    amountMinor: plan.amountMinor,
    currency: plan.currency,
    interval: plan.interval,
    intervalMonths: plan.intervalMonths,
    priceLabel: formatRub(plan.amountMinor),
    intervalLabel: formatInterval(plan),
  };
}

/**
 * The sellable ladder, in page order. Keeping this list explicit means a
 * retired plan can stay resolvable in history without becoming purchasable.
 */
const TIER_PLAN_IDS: ReadonlyArray<{
  tier: PaidPlanTier;
  monthly: PlanId;
  annual: PlanId;
}> = [
  { tier: "start", monthly: "start-monthly", annual: "start-annual" },
  { tier: "pro", monthly: "pro-monthly", annual: "pro-annual" },
  { tier: "team", monthly: "team-monthly", annual: "team-annual" },
  { tier: "business", monthly: "business-monthly", annual: "business-annual" },
];

/**
 * The four sellable tiers, in page order, with their monthly and annual
 * offers. The annual offer is null while the annual switch is off, which keeps
 * the page and the landing from inventing a yearly price.
 */
export function planTiers({
  annualEnabled,
}: {
  annualEnabled: boolean;
}): PlanTierOffer[] {
  return TIER_PLAN_IDS.map((entry) => {
    const monthly = PLANS[entry.monthly];
    const annual = annualEnabled ? PLANS[entry.annual] : null;

    return {
      tier: entry.tier,
      name: monthly.name,
      description: monthly.description,
      highlights: monthly.highlights,
      monthly: planOffer(monthly),
      annual: annual ? planOffer(annual) : null,
    };
  });
}

/**
 * Every sellable offer, flattened by tier and then by period. Kept for callers
 * that need a single list (the plan-change select, tests); the page itself
 * groups by tier through `planTiers`.
 */
export function planOffers({
  annualEnabled,
}: {
  annualEnabled: boolean;
}): PlanOffer[] {
  return planTiers({ annualEnabled }).flatMap((tier) =>
    tier.annual ? [tier.monthly, tier.annual] : [tier.monthly],
  );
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
