/**
 * White-label brand rules, kept pure so the command palette of a route, a
 * PDF builder and a unit test agree.
 *
 * The brand never copies the contractor profile. The name may be overridden
 * and an accent colour added, but the logo, contacts, signature and seal come
 * from the profile row. The capability map decides whether the override is
 * allowed: on every tier below «Бизнес» the profile name and the default accent
 * are used, so a downgrade never leaves a finished brand active by accident.
 */
import type { PdfBrand, PdfProfileSource } from "../estimates/pdf-view";

export const DEFAULT_ACCENT_COLOR = "#2563eb";
export const BRAND_NAME_MAX = 120;

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export type BrandSettingsSource = {
  brandName: string | null;
  accentColor: string | null;
  customDomain: string | null;
  domainVerifiedAt: Date | null;
};

export type BrandEntitlementFlags = {
  whiteLabel: boolean;
  contractorLogo: boolean;
  pdfWithoutAttribution: boolean;
};

export type DomainPhase = "none" | "pending" | "verified";

export type BrandView = {
  /** True only on a tier that grants white-label. */
  active: boolean;
  /** The brand name, or the profile name when no override is saved. */
  name: string;
  /** A logo that the current tier may print. */
  logo: string | null;
  /** Null on a tier without white-label, so no custom colour leaks. */
  accentColor: string | null;
  /** True shows «Сделано в Смете» on a client surface. */
  showServiceBrand: boolean;
  customDomain: string | null;
  domainPhase: DomainPhase;
};

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function trimmed(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;

  const result = value.trim();

  return result.length === 0 ? null : result;
}

/** Accept #rgb and #rrggbb, store one lower-case six-digit form. */
export function parseAccentColor(raw: string): string | null {
  const value = raw.trim();

  if (!HEX_COLOR.test(value)) return null;

  const digits = value.slice(1).toLowerCase();

  if (digits.length === 3) {
    return (
      "#" +
      digits
        .split("")
        .map((digit) => digit + digit)
        .join("")
    );
  }

  return "#" + digits;
}

/** A stored colour is trusted only when it still parses; a bad row is default. */
export function accentColorOrDefault(value: string | null | undefined): string {
  return (value ? parseAccentColor(value) : null) ?? DEFAULT_ACCENT_COLOR;
}

export type BrandNameInput = { brandName: string | null };

export function parseBrandName(raw: string): ParseResult<BrandNameInput> {
  const name = trimmed(raw);

  if (name !== null && name.length > BRAND_NAME_MAX) {
    return {
      ok: false,
      error: "Название бренда не длиннее " + BRAND_NAME_MAX + " символов.",
    };
  }

  return { ok: true, value: { brandName: name } };
}

export type BrandSettingsInput = {
  brandName: string | null;
  accentColor: string;
};

export function parseBrandSettings(
  formData: FormData,
): ParseResult<BrandSettingsInput> {
  const name = parseBrandName(
    typeof formData.get("brandName") === "string"
      ? String(formData.get("brandName"))
      : "",
  );

  if (!name.ok) return name;

  const rawColor =
    typeof formData.get("accentColor") === "string"
      ? String(formData.get("accentColor"))
      : "";
  const accentColor = parseAccentColor(rawColor);

  if (accentColor === null) {
    return { ok: false, error: "Акцентный цвет — это HEX, например #2563eb." };
  }

  return {
    ok: true,
    value: { brandName: name.value.brandName, accentColor },
  };
}

/** The derived phase of the stored custom domain. */
export function brandDomainPhase(
  settings: Pick<
    BrandSettingsSource,
    "customDomain" | "domainVerifiedAt"
  > | null,
): DomainPhase {
  if (!settings?.customDomain) return "none";

  return settings.domainVerifiedAt ? "verified" : "pending";
}

/**
 * Apply the capability map to the stored brand. A white-label tier may use the
 * saved name and accent; every other tier falls back to the profile identity.
 * The contractor logo keeps its own feature because it existed before
 * white-label; the accent never does.
 */
export function resolveBrand(
  profile: PdfProfileSource | null,
  settings: BrandSettingsSource | null,
  flags: BrandEntitlementFlags,
): BrandView {
  const profileName = trimmed(profile?.displayName);
  const savedName = flags.whiteLabel ? trimmed(settings?.brandName) : null;
  const name = savedName ?? profileName ?? "";
  const logo = profile?.logoDataUrl
    ? flags.whiteLabel || flags.contractorLogo
      ? profile.logoDataUrl
      : null
    : null;

  return {
    active: flags.whiteLabel,
    name,
    logo,
    accentColor: flags.whiteLabel
      ? accentColorOrDefault(settings?.accentColor)
      : null,
    showServiceBrand: !(flags.whiteLabel || flags.pdfWithoutAttribution),
    customDomain: settings?.customDomain ?? null,
    domainPhase: brandDomainPhase(settings),
  };
}

/**
 * The profile a PDF builder receives. The builder still owns the access
 * decisions (attribution, contractor logo); this only renames the contractor
 * and adds the accent so the layout has one source for brand values.
 */
export function applyBrandToProfile(
  profile: PdfProfileSource | null,
  brand: BrandView,
): PdfProfileSource | null {
  if (!profile && brand.name.length === 0 && !brand.accentColor) return null;

  const base: PdfProfileSource = profile ?? {
    displayName: "",
    phone: null,
    email: null,
    address: null,
    logoDataUrl: null,
  };

  return {
    ...base,
    displayName: brand.name.length > 0 ? brand.name : base.displayName,
    logoDataUrl: brand.logo,
    accentColor: brand.accentColor,
  };
}

/** The assets the invoice and act layouts need from the same brand. */
export function brandPdfAssets(brand: BrandView): PdfBrand {
  return {
    accentColor: brand.accentColor,
    logo: brand.logo,
    name: brand.name.length > 0 ? brand.name : null,
  };
}
