import {
  entitlementsForTier,
  freeEntitlements,
  type Entitlements,
} from "../billing/entitlements";
import type { PlanTierOffer } from "../billing/plans.server";
import { formatRub } from "../utils/money";

/**
 * The public price table's view model. It is built from the billing catalogue,
 * not from a copy on the landing: a plan price, its annual amount or a tier's
 * AI limit changes in one place and the page follows.
 *
 * The free tier is not a catalogue row, so it comes from `freeEntitlements()`
 * and carries the same limit the gates apply.
 */
export type LandingPlanCard = {
  tier: "free" | PlanTierOffer["tier"];
  name: string;
  description: string;
  priceLabel: string;
  /** Integer kopeck, used by the JSON-LD Offer without parsing the label. */
  priceMinor: number;
  /** "в месяц" or "без карты" under the price. */
  priceNote: string;
  annualLabel: string | null;
  annualSavingPercent: number | null;
  highlights: readonly string[];
  aiDraftsPerMonth: number;
  /** False when a highlight already names the monthly AI limit. */
  showAiDraftsLine: boolean;
  featured: boolean;
};

export type LandingPricing = {
  cards: LandingPlanCard[];
  /** True when at least one tier has a sellable annual plan. */
  annualEnabled: boolean;
};

function aiDrafts(entitlements: Entitlements): number {
  return entitlements.limits.aiDraftsPerMonth;
}

/** Annual saving against twelve monthly charges, rounded to whole percent. */
export function annualSavingPercent(
  monthlyAmountMinor: number,
  annualAmountMinor: number,
): number {
  if (monthlyAmountMinor <= 0) return 0;

  return Math.round((1 - annualAmountMinor / (monthlyAmountMinor * 12)) * 100);
}

const FREE_CARD: LandingPlanCard = {
  tier: "free",
  name: "Бесплатно",
  description: "Попробовать на настоящем заказчике и отправить первую смету.",
  priceLabel: formatRub(0),
  priceMinor: 0,
  priceNote: "без карты",
  annualLabel: null,
  annualSavingPercent: null,
  highlights: [
    "До трёх смет",
    "Полный редактор и итоги",
    "PDF с подписью сервиса",
    "Ссылка заказчику",
  ],
  aiDraftsPerMonth: aiDrafts(freeEntitlements()),
  showAiDraftsLine: true,
  featured: false,
};

export function buildLandingPricing(
  tiers: readonly PlanTierOffer[],
): LandingPricing {
  const cards: LandingPlanCard[] = [FREE_CARD];

  for (const tier of tiers) {
    const entitlements = entitlementsForTier(tier.tier, tier.monthly.planId);

    cards.push({
      tier: tier.tier,
      name: tier.name,
      description: tier.description,
      priceLabel: tier.monthly.priceLabel,
      priceMinor: tier.monthly.amountMinor,
      priceNote: "в месяц",
      annualLabel: tier.annual?.priceLabel ?? null,
      annualSavingPercent: tier.annual
        ? annualSavingPercent(tier.monthly.amountMinor, tier.annual.amountMinor)
        : null,
      highlights: tier.highlights,
      aiDraftsPerMonth: aiDrafts(entitlements),
      // Start, Pro and Team already list the limit in their highlights; the
      // business tier does not, so only it gets the generated line.
      showAiDraftsLine: !tier.highlights.some((highlight) =>
        highlight.includes("ИИ-чернов"),
      ),
      featured: tier.tier === "pro",
    });
  }

  return {
    cards,
    annualEnabled: tiers.some((tier) => tier.annual !== null),
  };
}

/** "3 ИИ-черновика" / "1 500 ИИ-черновиков" for the price card footnote. */
export function formatAiDrafts(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? "черновик"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "черновика"
        : "черновиков";

  const grouped = String(count).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

  return grouped + " ИИ-" + word + " в месяц";
}
