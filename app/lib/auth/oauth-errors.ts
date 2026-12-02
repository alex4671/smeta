import { socialCallbackPhase, socialPhaseMessage } from "./social-phase";

/**
 * The message for a login page that was reached from an OAuth redirect, or
 * null when the query carries no known OAuth state.
 *
 * The phase module owns the message tables; this stays a thin wrapper so the
 * login route keeps one stable call.
 */
export function oauthStatusMessage(
  oauth: string | null,
  error: string | null,
): string | null {
  const phase = socialCallbackPhase(oauth, error);

  return phase === null ? null : socialPhaseMessage(phase);
}
