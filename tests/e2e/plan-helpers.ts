import type { Page } from "@playwright/test";

import { seedSubscription } from "./billing-helpers";
import { signUp } from "./helpers";

/**
 * Sign up, then seed the subscription the test needs. The paid features are
 * server-gated from the same subscription row the billing suite already seats,
 * so a journey that exercises the money cycle starts on the plan that owns it.
 * The default is the catalogue's Про plan; pass another identifier only when
 * the test is about a different tier.
 */
export async function signUpOnPlan(
  page: Page,
  planId = "pro-monthly",
): Promise<string> {
  const email = await signUp(page);

  seedSubscription(email, { planId });

  return email;
}
