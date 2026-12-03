import { describe, expect, it } from "vitest";

import {
  accentColorOrDefault,
  applyBrandToProfile,
  brandDomainPhase,
  brandPdfAssets,
  DEFAULT_ACCENT_COLOR,
  parseAccentColor,
  parseBrandName,
  parseBrandSettings,
  resolveBrand,
  type BrandSettingsSource,
} from "../../app/lib/brand/brand";
import {
  entitlementsForTier,
  freeEntitlements,
  type Entitlements,
} from "../../app/lib/billing/entitlements";
import type { PdfProfileSource } from "../../app/lib/estimates/pdf-view";

const LOGO = "data:image/png;base64,AAAA";

function profile(overrides: Partial<PdfProfileSource> = {}): PdfProfileSource {
  return {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "brigada@example.com",
    address: "Москва, ул. Строителей, 7",
    logoDataUrl: LOGO,
    signatureDataUrl: "data:image/png;base64,SIG",
    stampDataUrl: "data:image/png;base64,STAMP",
    ...overrides,
  };
}

function settings(
  overrides: Partial<BrandSettingsSource> = {},
): BrandSettingsSource {
  return {
    brandName: "СтройМастер",
    accentColor: "#c2410c",
    customDomain: "master.ru",
    domainVerifiedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

function flags(entitlements: Entitlements) {
  return {
    whiteLabel: entitlements.features.whiteLabel,
    contractorLogo: entitlements.features.contractorLogo,
    pdfWithoutAttribution: entitlements.features.pdfWithoutAttribution,
  };
}

describe("accent colour parsing", () => {
  it("accepts three- and six-digit hex and stores lower case", () => {
    expect(parseAccentColor("#ABC")).toBe("#aabbcc");
    expect(parseAccentColor(" #C2410C ")).toBe("#c2410c");
  });

  it("refuses a named colour, a short value and an empty value", () => {
    expect(parseAccentColor("red")).toBeNull();
    expect(parseAccentColor("#12")).toBeNull();
    expect(parseAccentColor("")).toBeNull();
  });

  it("falls back to the default instead of printing a broken colour", () => {
    expect(accentColorOrDefault("not-a-colour")).toBe(DEFAULT_ACCENT_COLOR);
    expect(accentColorOrDefault(null)).toBe(DEFAULT_ACCENT_COLOR);
    expect(accentColorOrDefault("#123456")).toBe("#123456");
  });
});

describe("brand form parsing", () => {
  it("reads a name and a colour", () => {
    const form = new FormData();

    form.set("brandName", "  СтройМастер  ");
    form.set("accentColor", "#ABC");

    expect(parseBrandSettings(form)).toEqual({
      ok: true,
      value: { brandName: "СтройМастер", accentColor: "#aabbcc" },
    });
  });

  it("turns an empty name into null and validates the colour", () => {
    const form = new FormData();

    form.set("brandName", "   ");
    form.set("accentColor", "#c2410c");

    expect(parseBrandSettings(form)).toEqual({
      ok: true,
      value: { brandName: null, accentColor: "#c2410c" },
    });

    form.set("accentColor", "orange");
    expect(parseBrandSettings(form).ok).toBe(false);
  });

  it("caps the brand name", () => {
    expect(parseBrandName("a".repeat(121)).ok).toBe(false);
    expect(parseBrandName("a".repeat(120)).ok).toBe(true);
  });
});

describe("brand application", () => {
  it("keeps the service attribution and no logo on the free tier", () => {
    const view = resolveBrand(profile(), settings(), flags(freeEntitlements()));

    expect(view).toMatchObject({
      active: false,
      name: "Бригада Ивана",
      logo: null,
      accentColor: null,
      showServiceBrand: true,
      customDomain: "master.ru",
      domainPhase: "verified",
    });
  });

  it("prints the contractor logo on Старт without a custom accent", () => {
    const view = resolveBrand(
      profile(),
      settings(),
      flags(entitlementsForTier("start", "start-monthly")),
    );

    expect(view).toMatchObject({
      active: false,
      name: "Бригада Ивана",
      logo: LOGO,
      accentColor: null,
      showServiceBrand: false,
    });
  });

  it("applies the saved brand on Бизнес and hides the service name", () => {
    const view = resolveBrand(
      profile(),
      settings(),
      flags(entitlementsForTier("business", "business-monthly")),
    );

    expect(view).toMatchObject({
      active: true,
      name: "СтройМастер",
      logo: LOGO,
      accentColor: "#c2410c",
      showServiceBrand: false,
      customDomain: "master.ru",
      domainPhase: "verified",
    });
  });

  it("falls back to the profile name when the brand name is empty", () => {
    const view = resolveBrand(
      profile(),
      settings({ brandName: null }),
      flags(entitlementsForTier("business", "business-monthly")),
    );

    expect(view.name).toBe("Бригада Ивана");
    expect(view.accentColor).toBe("#c2410c");
  });

  it("ignores a saved brand after a downgrade", () => {
    const view = resolveBrand(profile(), settings(), flags(freeEntitlements()));

    expect(view.name).toBe("Бригада Ивана");
    expect(view.accentColor).toBeNull();
    expect(view.active).toBe(false);
  });

  it("turns the stored domain into a phase", () => {
    expect(brandDomainPhase(null)).toBe("none");
    expect(
      brandDomainPhase({ customDomain: "master.ru", domainVerifiedAt: null }),
    ).toBe("pending");
    expect(
      brandDomainPhase({
        customDomain: "master.ru",
        domainVerifiedAt: new Date(),
      }),
    ).toBe("verified");
  });
});

describe("brand assets for documents", () => {
  it("renames the profile, keeps the asset fields and adds the accent", () => {
    const view = resolveBrand(
      profile(),
      settings(),
      flags(entitlementsForTier("business", "business-monthly")),
    );
    const branded = applyBrandToProfile(profile(), view);

    expect(branded).toMatchObject({
      displayName: "СтройМастер",
      logoDataUrl: LOGO,
      accentColor: "#c2410c",
      phone: "+7 900 111-22-33",
      signatureDataUrl: "data:image/png;base64,SIG",
    });
  });

  it("passes the same values to invoice and act layouts", () => {
    const view = resolveBrand(
      profile(),
      settings(),
      flags(entitlementsForTier("business", "business-monthly")),
    );

    expect(brandPdfAssets(view)).toEqual({
      accentColor: "#c2410c",
      logo: LOGO,
      name: "СтройМастер",
    });
  });
});
