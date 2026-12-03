import { randomBytes, randomUUID } from "node:crypto";
import { resolveTxt } from "node:dns/promises";

import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";

import { getEntitlements } from "../billing/entitlement.server";
import type { Entitlements } from "../billing/entitlements";
import { db } from "../db/db.server";
import { brandSettings } from "../db/brand-schema";
import type { PdfProfileSource } from "../estimates/pdf-view";
import { getProfileForUser } from "../profile/profile.server";
import {
  applyBrandToProfile,
  brandDomainPhase,
  resolveBrand,
  type BrandSettingsInput,
  type BrandView,
  type DomainPhase,
} from "./brand";
import {
  DOMAIN_VERIFICATION_TOKEN_PREFIX,
  domainAliases,
  domainVerificationInstructions,
  normalizeCustomDomain,
  normalizeHost,
  proofMatches,
  type DomainInstructions,
} from "./domain";

/**
 * Persistence for the white-label settings and the explicit ownership check.
 *
 * Every read and write is scoped by the signed-in user id, so another owner's
 * brand is unknown rather than forbidden. The capability gate is applied when
 * the brand is read for a client surface and when the settings route runs; a
 * downgraded owner therefore stops routing a custom domain on the next request
 * without deleting the saved settings.
 */

export type BrandSettingsRow = typeof brandSettings.$inferSelect;

export async function getBrandSettings(
  userId: string,
): Promise<BrandSettingsRow | null> {
  const [row] = await db
    .select()
    .from(brandSettings)
    .where(eq(brandSettings.userId, userId))
    .limit(1);

  return row ?? null;
}

/** Save the name and accent; the domain has its own intents. */
export async function saveBrandSettings(
  userId: string,
  input: BrandSettingsInput,
): Promise<void> {
  await db
    .insert(brandSettings)
    .values({
      id: randomUUID(),
      userId,
      brandName: input.brandName,
      accentColor: input.accentColor,
    })
    .onConflictDoUpdate({
      target: brandSettings.userId,
      set: {
        brandName: input.brandName,
        accentColor: input.accentColor,
      },
    })
    .run();
}

export function createDomainToken(): string {
  return DOMAIN_VERIFICATION_TOKEN_PREFIX + randomBytes(16).toString("hex");
}

export type SetDomainResult =
  | {
      ok: true;
      settings: BrandSettingsRow;
      instructions: DomainInstructions;
    }
  | { ok: false; error: string };

async function isDomainTaken(
  domain: string,
  exceptUserId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: brandSettings.id })
    .from(brandSettings)
    .where(
      and(
        inArray(brandSettings.customDomain, domainAliases(domain)),
        ne(brandSettings.userId, exceptUserId),
      ),
    )
    .limit(1);

  return Boolean(row);
}

/**
 * Save or replace the custom domain and issue a fresh proof token. A changed
 * domain always starts pending: a previous verified stamp must not carry over
 * to a host the owner has not proven.
 */
export async function setCustomDomain(
  userId: string,
  rawDomain: string,
): Promise<SetDomainResult> {
  const normalized = normalizeCustomDomain(rawDomain);

  if (!normalized.ok) return normalized;

  if (await isDomainTaken(normalized.domain, userId)) {
    return {
      ok: false,
      error: "Этот домен уже подключён в другом аккаунте.",
    };
  }

  const token = createDomainToken();

  try {
    const [row] = await db
      .insert(brandSettings)
      .values({
        id: randomUUID(),
        userId,
        customDomain: normalized.domain,
        domainToken: token,
        domainVerifiedAt: null,
      })
      .onConflictDoUpdate({
        target: brandSettings.userId,
        set: {
          customDomain: normalized.domain,
          domainToken: token,
          domainVerifiedAt: null,
        },
      })
      .returning();

    if (!row) return { ok: false, error: "Не удалось сохранить домен." };

    return {
      ok: true,
      settings: row,
      instructions: domainVerificationInstructions(normalized.domain, token),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";

    if (message.includes("brand_settings.custom_domain")) {
      return {
        ok: false,
        error: "Этот домен уже подключён в другом аккаунте.",
      };
    }

    throw error;
  }
}

export async function removeCustomDomain(userId: string): Promise<void> {
  await db
    .update(brandSettings)
    .set({
      customDomain: null,
      domainToken: null,
      domainVerifiedAt: null,
    })
    .where(eq(brandSettings.userId, userId))
    .run();
}

export type DomainVerificationMethod = "dns" | "file";

export type DomainVerifierDeps = {
  resolveTxt?: (name: string) => Promise<string[][]>;
  fetchText?: (url: string) => Promise<string>;
};

async function defaultFetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(5_000),
    headers: { accept: "text/plain" },
  });

  if (!response.ok) {
    throw new Error("HTTP " + response.status);
  }

  const body = await response.text();

  // A hosting page is not a proof file; cap what is read even when the server
  // streams more than the token.
  return body.slice(0, 4_096);
}

/** DNS TXT proof. The answer is the token, possibly split into chunks. */
export async function verifyDomainByDns(
  domain: string,
  token: string,
  deps: DomainVerifierDeps = {},
): Promise<boolean> {
  const lookup = deps.resolveTxt ?? resolveTxt;
  const records = await lookup("_smeta." + domain);

  return records.some((chunks) => proofMatches(chunks.join(""), token));
}

/** Well-known file proof at https://<domain>/.well-known/... */
export async function verifyDomainByFile(
  domain: string,
  token: string,
  deps: DomainVerifierDeps = {},
): Promise<boolean> {
  const read = deps.fetchText ?? defaultFetchText;
  const instructions = domainVerificationInstructions(domain, token);
  const body = await read(instructions.fileUrl);

  return proofMatches(body, token);
}

export type VerifyDomainResult =
  | { ok: true; settings: BrandSettingsRow }
  | { ok: false; error: string };

const FAILED_VERIFICATION: Record<DomainVerificationMethod, string> = {
  dns: "Запись TXT не найдена или ещё не обновилась. Проверьте запись и попробуйте снова.",
  file: "Файл подтверждения не найден или содержит другой код. Проверьте адрес и содержимое.",
};

/** Run the chosen proof and stamp the row only when it matches. */
export async function verifyDomainForUser(
  userId: string,
  method: DomainVerificationMethod,
  deps: DomainVerifierDeps = {},
): Promise<VerifyDomainResult> {
  const settings = await getBrandSettings(userId);

  if (!settings?.customDomain || !settings.domainToken) {
    return { ok: false, error: "Сначала укажите свой домен." };
  }

  try {
    const proven =
      method === "dns"
        ? await verifyDomainByDns(
            settings.customDomain,
            settings.domainToken,
            deps,
          )
        : await verifyDomainByFile(
            settings.customDomain,
            settings.domainToken,
            deps,
          );

    if (!proven) return { ok: false, error: FAILED_VERIFICATION[method] };
  } catch {
    return { ok: false, error: FAILED_VERIFICATION[method] };
  }

  const [row] = await db
    .update(brandSettings)
    .set({ domainVerifiedAt: new Date() })
    .where(eq(brandSettings.userId, userId))
    .returning();

  if (!row) return { ok: false, error: "Не удалось сохранить проверку." };

  return { ok: true, settings: row };
}

function flagsFrom(entitlements: Entitlements) {
  return {
    whiteLabel: entitlements.features.whiteLabel,
    contractorLogo: entitlements.features.contractorLogo,
    pdfWithoutAttribution: entitlements.features.pdfWithoutAttribution,
  };
}

export type BrandContext = {
  view: BrandView;
  /** The profile with the brand name, logo and accent applied. */
  profile: PdfProfileSource | null;
  /** The same capability map the brand was resolved against. */
  entitlements: Entitlements;
};

export type BrandContextOptions = {
  profile?: PdfProfileSource | null;
  entitlements?: Entitlements;
};

/**
 * The one read every client surface uses. Fetching the profile and the
 * entitlement map is optional so a route that already has them does not query
 * twice; the result still goes through the same gate.
 */
export async function loadBrand(
  userId: string,
  options: BrandContextOptions = {},
): Promise<BrandContext> {
  const [profile, settings, entitlements] = await Promise.all([
    options.profile !== undefined
      ? Promise.resolve(options.profile)
      : getProfileForUser(userId),
    getBrandSettings(userId),
    options.entitlements !== undefined
      ? Promise.resolve(options.entitlements)
      : getEntitlements(userId),
  ]);

  const view = resolveBrand(profile, settings, flagsFrom(entitlements));

  return {
    view,
    profile: applyBrandToProfile(profile, view),
    entitlements,
  };
}

export type ResolvedCustomDomain = {
  userId: string;
  settings: BrandSettingsRow;
};

/**
 * A verified host that may route. The owner must still grant white-label now:
 * a downgraded account keeps the saved row but stops claiming the domain.
 */
export async function findVerifiedBrandByHost(
  host: string | null | undefined,
): Promise<ResolvedCustomDomain | null> {
  const normalizedHost = normalizeHost(host);

  if (!normalizedHost) return null;

  // A stored apex answers at www too, and a stored www answers at the apex.
  const candidates = [...new Set(domainAliases(normalizedHost))];

  const [row] = await db
    .select()
    .from(brandSettings)
    .where(
      and(
        inArray(brandSettings.customDomain, candidates),
        isNotNull(brandSettings.domainVerifiedAt),
      ),
    )
    .limit(1);

  if (!row) return null;

  const entitlements = await getEntitlements(row.userId);

  if (!entitlements.features.whiteLabel) return null;

  return { userId: row.userId, settings: row };
}

/** The settings screen's derived phase, re-exported for the route. */
export { brandDomainPhase };
export type { DomainPhase };
