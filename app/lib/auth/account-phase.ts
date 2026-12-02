/**
 * The account page's two machines, derived from the stored facts rather than
 * from field-presence checks.
 *
 * Password phase
 *   none    the loader has not run or knows nothing about a credential
 *   change  the account stores a credential password
 *   set     the account is OAuth-only; it has no password to ask for
 *
 * Deletion phase
 *   blocked the subscription still grants Pro access; deleting the user would
 *           abandon a chargeable payment method (prepareAccountDeletion's rule)
 *   cleanup a non-entitled subscription row exists; deletion must cancel it,
 *           forget the method and revoke the autopayment consent first
 *   delete  no subscription is stored, so the user row can go as it is
 *
 * The deletion phase is the page's view of the same rule the server gate
 * applies in `prepareAccountDeletion`; the two must agree for every row, and
 * a test seeds free, active, past-due and canceled rows to prove it.
 */

export type PasswordPhase =
  | { phase: "none" }
  | { phase: "change" }
  | { phase: "set" };

export type DeletionPhase =
  | { phase: "blocked" }
  | { phase: "cleanup" }
  | { phase: "delete" };

export type AccountPhases = {
  password: PasswordPhase;
  deletion: DeletionPhase;
};

/**
 * `null` is the pre-loader state: no credential has been read yet. A real
 * account is either `true` (change) or `false` (set).
 */
export function passwordPhase(hasPassword: boolean | null): PasswordPhase {
  if (hasPassword === null) return { phase: "none" };

  return hasPassword ? { phase: "change" } : { phase: "set" };
}

/**
 * Entitlement wins over the row: a subscription that still grants access
 * blocks deletion whatever the stored status says.
 */
export function deletionPhase(input: {
  hasProAccess: boolean;
  hasSubscription: boolean;
}): DeletionPhase {
  if (input.hasProAccess) return { phase: "blocked" };

  return input.hasSubscription ? { phase: "cleanup" } : { phase: "delete" };
}

export function accountPhases(input: {
  hasPassword: boolean | null;
  hasProAccess: boolean;
  hasSubscription: boolean;
}): AccountPhases {
  return {
    password: passwordPhase(input.hasPassword),
    deletion: deletionPhase(input),
  };
}
