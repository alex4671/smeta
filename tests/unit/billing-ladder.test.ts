import { describe, expect, it } from "vitest";

import {
  ENTITLEMENT_FEATURES,
  entitlementsForTier,
  freeEntitlements,
} from "../../app/lib/billing/entitlements";
import {
  annualAmountMinor,
  getPlan,
  planForAmount,
  planTiers,
} from "../../app/lib/billing/plans.server";
import { pdfAccessFromEntitlements } from "../../app/lib/estimates/pdf-access";

/**
 * The deliberate price pin for the five-tier ladder. Every other billing test
 * derives its amounts from the catalogue.
 */
describe("tariff ladder catalogue", () => {
  const monthlyPrices: Array<[string, number, string]> = [
    ["start-monthly", 69_000, "690 ₽"],
    ["pro-monthly", 149_000, "1 490 ₽"],
    ["team-monthly", 299_000, "2 990 ₽"],
    ["business-monthly", 699_000, "6 990 ₽"],
  ];

  for (const [planId, amountMinor, label] of monthlyPrices) {
    it("prices " + planId + " at " + label, () => {
      expect(getPlan(planId)).toMatchObject({
        id: planId,
        amountMinor,
        currency: "RUB",
        interval: "month",
        intervalMonths: 1,
      });
    });
  }

  it("derives every annual price from twelve months less 15%", () => {
    for (const [planId] of monthlyPrices) {
      const monthly = getPlan(planId)!;
      const annualId = planId.replace("-monthly", "-annual");
      const annual = getPlan(annualId)!;

      expect(annual.amountMinor).toBe(annualAmountMinor(monthly.amountMinor));
      expect(annual).toMatchObject({
        interval: "year",
        intervalMonths: 12,
        tier: monthly.tier,
      });
    }

    expect(annualAmountMinor(149_000)).toBe(1_519_800);
    expect(annualAmountMinor(69_000)).toBe(703_800);
    expect(annualAmountMinor(299_000)).toBe(3_049_800);
    expect(annualAmountMinor(699_000)).toBe(7_129_800);
  });

  it("groups the four sellable tiers with monthly and annual labels", () => {
    const tiers = planTiers({ annualEnabled: true });

    expect(tiers.map((tier) => tier.tier)).toEqual([
      "start",
      "pro",
      "team",
      "business",
    ]);
    expect(tiers[0].monthly.priceLabel).toBe("690 ₽");
    expect(tiers[1].monthly.priceLabel).toBe("1 490 ₽");
    expect(tiers[1].annual?.priceLabel).toBe("15 198 ₽");
    expect(tiers[2].monthly.priceLabel).toBe("2 990 ₽");
    expect(tiers[3].annual?.priceLabel).toBe("71 298 ₽");
    expect(tiers[3].name).toBe("Бизнес");
    expect(tiers[3].highlights.length).toBeGreaterThan(0);
  });

  it("hides annual offers while the switch is off", () => {
    const tiers = planTiers({ annualEnabled: false });

    expect(tiers.every((tier) => tier.annual === null)).toBe(true);
    expect(tiers.map((tier) => tier.monthly.planId)).toEqual([
      "start-monthly",
      "pro-monthly",
      "team-monthly",
      "business-monthly",
    ]);
  });

  it("resolves legacy amounts to the repriced plan without losing the frozen amount", () => {
    expect(planForAmount(199_000, "RUB")).toMatchObject({
      id: "pro-monthly",
      tier: "pro",
      amountMinor: 199_000,
    });
    expect(planForAmount(2_029_800, "rub")).toMatchObject({
      id: "pro-annual",
      amountMinor: 2_029_800,
    });
    expect(planForAmount(990_000, "RUB")).toMatchObject({
      id: "business-monthly",
      amountMinor: 990_000,
    });
    expect(planForAmount(10_098_000, "RUB")).toMatchObject({
      id: "business-annual",
      amountMinor: 10_098_000,
    });
  });

  it("keeps every catalogue and legacy amount unique per currency", () => {
    const amounts = [
      69_000, 703_800, 149_000, 1_519_800, 299_000, 3_049_800, 699_000,
      7_129_800, 199_000, 2_029_800, 990_000, 10_098_000,
    ];

    expect(new Set(amounts).size).toBe(amounts.length);
    for (const amount of amounts) {
      expect(planForAmount(amount, "RUB")).not.toBeNull();
    }
  });

  it("ignores an amount outside the catalogue and its legacy map", () => {
    expect(planForAmount(1, "RUB")).toBeNull();
    expect(planForAmount(149_000, "USD")).toBeNull();
  });
});

describe("entitlements map", () => {
  it("gives the free tier three estimates and no paid capability", () => {
    const entitlements = freeEntitlements();

    expect(entitlements).toMatchObject({
      tier: "free",
      planId: null,
      limits: { estimates: 3, users: 1, aiDraftsPerMonth: 3 },
    });
    expect(entitlements.features.pdfWithoutAttribution).toBe(false);
    expect(entitlements.features.contractorLogo).toBe(false);
    // The public page moved to Бригада/Бизнес in ticket 30 (ADR 0006).
    expect(entitlements.features.publicPage).toBe(false);
    expect(entitlements.features.api).toBe(false);
  });

  it("defines every capability for every tier", () => {
    for (const tier of ["free", "start", "pro", "team", "business"] as const) {
      const entitlements =
        tier === "free"
          ? freeEntitlements()
          : entitlementsForTier(tier, tier + "-monthly");

      for (const feature of ENTITLEMENT_FEATURES) {
        expect(typeof entitlements.features[feature]).toBe("boolean");
      }
    }
  });

  it("unlocks documents and the price book from Старт", () => {
    const start = entitlementsForTier("start", "start-monthly");

    expect(start.features.estimateUnlimited).toBe(true);
    expect(start.features.priceBook).toBe(true);
    expect(start.features.pdfWithoutAttribution).toBe(true);
    expect(start.features.contractorLogo).toBe(true);
    expect(start.features.variants).toBe(false);
    expect(start.limits.estimates).toBeNull();
  });

  it("adds the money cycle on Про", () => {
    const pro = entitlementsForTier("pro", "pro-monthly");

    expect(pro.features.variants).toBe(true);
    expect(pro.features.materials).toBe(true);
    expect(pro.features.approval).toBe(true);
    expect(pro.features.act).toBe(true);
    expect(pro.features.payments).toBe(true);
    expect(pro.features.photos).toBe(true);
    expect(pro.features.telegram).toBe(true);
    expect(pro.limits.aiDraftsPerMonth).toBe(200);
  });

  it("adds the public page, roles and API on Бригада", () => {
    const team = entitlementsForTier("team", "team-monthly");

    expect(team.features.publicPage).toBe(true);
    expect(team.features.teamRoles).toBe(true);
    expect(team.features.api).toBe(true);
    expect(team.limits.users).toBe(5);
  });

  it("adds white-label and the largest team on Бизнес", () => {
    const business = entitlementsForTier("business", "business-monthly");

    expect(business.features.whiteLabel).toBe(true);
    expect(business.features.api).toBe(true);
    expect(business.limits.users).toBe(20);
    expect(business.limits.aiDraftsPerMonth).toBe(1_500);
  });

  it("marks the estimate cap as unlimited exactly when the feature says so", () => {
    expect(ENTITLEMENT_FEATURES.length).toBeGreaterThan(10);
    for (const tier of ["start", "pro", "team", "business"] as const) {
      const entitlements = entitlementsForTier(tier, tier + "-monthly");

      expect(entitlements.features.estimateUnlimited).toBe(
        entitlements.limits.estimates === null,
      );
    }
  });
});

describe("PDF capability mapping", () => {
  it("keeps a free document attributed and a paid one clean with a logo", () => {
    expect(pdfAccessFromEntitlements(freeEntitlements())).toEqual({
      pro: false,
      watermark: true,
      contractorLogo: false,
    });
    expect(
      pdfAccessFromEntitlements(entitlementsForTier("start", "start-monthly")),
    ).toEqual({
      pro: true,
      watermark: false,
      contractorLogo: true,
    });
  });
});
