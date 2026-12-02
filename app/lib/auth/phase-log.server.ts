import { transitionLog, type TransitionLogOutcome } from "../state-machine";

/**
 * One structured auth phase line per applied or rejected transition.
 *
 * The shared `transitionLog` shape is the contract; this helper only fixes the
 * argument order for the auth machines so a guard, an OAuth start and a
 * verified-address patch log the same five facts.
 */
export function logPhase(
  machine: string,
  from: string,
  event: string,
  to: string,
  outcome: TransitionLogOutcome,
  reason?: string,
): void {
  transitionLog({
    machine,
    from,
    event,
    to,
    outcome,
    ...(reason === undefined ? {} : { reason }),
  });
}
