/**
 * Shared shape for explicit state machines.
 *
 * Every machine names a phase, names the events that already happened, and
 * asks a pure transition function what to do. The transition either applies a
 * next state or rejects the event with a named reason; a rejected transition
 * never writes. Persistence, conditional SQL guards and provider calls stay in
 * the owning flow module.
 *
 * This module is deliberately tiny: plain TypeScript discriminated unions, no
 * state library and no generic machine kernel.
 */

export type AppliedTransition<S> = { applied: true; next: S };
export type RejectedTransition<R> = { applied: false; reason: R };

export type TransitionOutcome<S, R> =
  | AppliedTransition<S>
  | RejectedTransition<R>;

export function applied<S>(next: S): AppliedTransition<S> {
  return { applied: true, next };
}

export function rejected<R>(reason: R): RejectedTransition<R> {
  return { applied: false, reason };
}

export type TransitionLogOutcome = "applied" | "rejected";

export type TransitionLogEntry = {
  machine: string;
  from: string;
  event: string;
  to: string;
  outcome: TransitionLogOutcome;
  /** A named rejection reason, never card data or a payment method id. */
  reason?: string;
};

/**
 * One structured lifecycle line per applied or rejected transition. It carries
 * only names and phases; there is no details bag, so card data and a stored
 * payment method identifier cannot leak through this helper.
 */
export function transitionLog(entry: TransitionLogEntry): void {
  console.info(
    JSON.stringify({
      scope: "state-machine",
      machine: entry.machine,
      from: entry.from,
      event: entry.event,
      to: entry.to,
      outcome: entry.outcome,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      at: new Date().toISOString(),
    }),
  );
}
