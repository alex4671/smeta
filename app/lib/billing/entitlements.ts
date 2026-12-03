/**
 * The capability map: what a plan lets a user do, separated from the plan's
 * name and price.
 *
 * Every server gate reads this object instead of asking "is this Pro?".
 * Adding a tier, changing what a tier includes or re-pricing a plan is a
 * catalogue change plus, at most, one row in this file. The map has no clock,
 * no database and no money: the entitlement selector in
 * `entitlement.server.ts` decides whether a subscription grants anything at
 * all, then hands the plan tier here.
 *
 * The free tier is not a plan row. It is the absence of a subscription, so it
 * has no plan identifier and is produced by `freeEntitlements()`.
 */

export const PLAN_TIERS = ["free", "start", "pro", "team", "business"] as const;

export type PlanTier = (typeof PLAN_TIERS)[number];

export const ENTITLEMENT_FEATURES = [
  "estimateUnlimited",
  "priceBook",
  "pdfWithoutAttribution",
  "contractorLogo",
  "variants",
  "materials",
  "aiAuditReport",
  "approval",
  "act",
  "payments",
  "photos",
  "telegram",
  "publicPage",
  "proWorkspace",
  "teamRoles",
  "api",
  "whiteLabel",
] as const;

export type EntitlementFeature = (typeof ENTITLEMENT_FEATURES)[number];

export type EntitlementLimits = {
  /** `null` means unlimited; the free tier has three. */
  estimates: number | null;
  users: number;
  aiDraftsPerMonth: number;
  /** Paid full inspections; the free summary is rate-limited, not counted. */
  aiAuditsPerMonth: number;
  /** Floor-plan parses; manual room entry is not counted. */
  aiFloorPlansPerMonth: number;
  /** Old-estimate imports labelled and parsed by the AI seam. */
  aiImportsPerMonth: number;
  /** Sales follow-up messages prepared by the AI seam. */
  aiFollowUpsPerMonth: number;
};

export type Entitlements = {
  tier: PlanTier;
  /** Null for the free tier: it has no catalogue row. */
  planId: string | null;
  features: Record<EntitlementFeature, boolean>;
  limits: EntitlementLimits;
};

type TierDefinition = {
  features: Record<EntitlementFeature, boolean>;
  limits: EntitlementLimits;
};

const FREE_FEATURES: Record<EntitlementFeature, boolean> = {
  estimateUnlimited: false,
  priceBook: false,
  pdfWithoutAttribution: false,
  contractorLogo: false,
  variants: false,
  materials: false,
  aiAuditReport: false,
  approval: false,
  act: false,
  payments: false,
  photos: false,
  telegram: false,
  publicPage: false,
  proWorkspace: false,
  teamRoles: false,
  api: false,
  whiteLabel: false,
};

const START_FEATURES: Record<EntitlementFeature, boolean> = {
  ...FREE_FEATURES,
  estimateUnlimited: true,
  priceBook: true,
  pdfWithoutAttribution: true,
  contractorLogo: true,
  proWorkspace: true,
  aiAuditReport: true,
};

const PRO_FEATURES: Record<EntitlementFeature, boolean> = {
  ...START_FEATURES,
  variants: true,
  materials: true,
  // The approved 1 490 ₽ offer is the money cycle, not a wider editor:
  // approval, acts, payments, photos and Telegram belong here.
  approval: true,
  act: true,
  payments: true,
  photos: true,
  telegram: true,
};

const TEAM_FEATURES: Record<EntitlementFeature, boolean> = {
  ...PRO_FEATURES,
  publicPage: true,
  teamRoles: true,
  api: true,
};

const BUSINESS_FEATURES: Record<EntitlementFeature, boolean> = {
  ...TEAM_FEATURES,
  whiteLabel: true,
};

const TIERS: Record<Exclude<PlanTier, "free">, TierDefinition> = {
  start: {
    features: START_FEATURES,
    limits: {
      estimates: null,
      users: 1,
      aiDraftsPerMonth: 50,
      aiAuditsPerMonth: 20,
      aiFloorPlansPerMonth: 20,
      aiImportsPerMonth: 20,
      aiFollowUpsPerMonth: 30,
    },
  },
  pro: {
    features: PRO_FEATURES,
    limits: {
      estimates: null,
      users: 1,
      aiDraftsPerMonth: 200,
      aiAuditsPerMonth: 50,
      aiFloorPlansPerMonth: 50,
      aiImportsPerMonth: 50,
      aiFollowUpsPerMonth: 100,
    },
  },
  team: {
    features: TEAM_FEATURES,
    limits: {
      estimates: null,
      users: 5,
      aiDraftsPerMonth: 500,
      aiAuditsPerMonth: 150,
      aiFloorPlansPerMonth: 150,
      aiImportsPerMonth: 150,
      aiFollowUpsPerMonth: 250,
    },
  },
  business: {
    features: BUSINESS_FEATURES,
    limits: {
      estimates: null,
      users: 20,
      aiDraftsPerMonth: 1_500,
      aiAuditsPerMonth: 500,
      aiFloorPlansPerMonth: 500,
      aiImportsPerMonth: 500,
      aiFollowUpsPerMonth: 750,
    },
  },
};

function copy(definition: TierDefinition): {
  features: Record<EntitlementFeature, boolean>;
  limits: EntitlementLimits;
} {
  return {
    features: { ...definition.features },
    limits: { ...definition.limits },
  };
}

/** The tier-free account: three estimates, full editor, attributed PDF. */
export function freeEntitlements(): Entitlements {
  return {
    tier: "free",
    planId: null,
    features: { ...FREE_FEATURES },
    limits: {
      estimates: 3,
      users: 1,
      aiDraftsPerMonth: 3,
      aiAuditsPerMonth: 0,
      aiFloorPlansPerMonth: 3,
      aiImportsPerMonth: 3,
      aiFollowUpsPerMonth: 3,
    },
  };
}

/** A paid tier's map. The plan identifier is kept for auditing and display. */
export function entitlementsForTier(
  tier: Exclude<PlanTier, "free">,
  planId: string,
): Entitlements {
  const definition = TIERS[tier];

  return {
    tier,
    planId,
    ...copy(definition),
  };
}

/** The estimate cap a gate should apply: three, or unlimited on every paid tier. */
export function estimateLimit(entitlements: Entitlements): number | null {
  return entitlements.limits.estimates;
}

/** Whether the map grants the named capability. */
export function allows(
  entitlements: Entitlements,
  feature: EntitlementFeature,
): boolean {
  return entitlements.features[feature];
}
