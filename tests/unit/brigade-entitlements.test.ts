import { describe, expect, it } from "vitest";

import {
  entitlementsForTier,
  freeEntitlements,
} from "../../app/lib/billing/entitlements";

describe("public page entitlement", () => {
  it("is closed on the free tier and on Старт and Про", () => {
    expect(freeEntitlements().features.publicPage).toBe(false);
    expect(
      entitlementsForTier("start", "start-monthly").features.publicPage,
    ).toBe(false);
    expect(entitlementsForTier("pro", "pro-monthly").features.publicPage).toBe(
      false,
    );
  });

  it("is open on Бригада and Бизнес", () => {
    expect(
      entitlementsForTier("team", "team-monthly").features.publicPage,
    ).toBe(true);
    expect(
      entitlementsForTier("business", "business-monthly").features.publicPage,
    ).toBe(true);
  });
});
