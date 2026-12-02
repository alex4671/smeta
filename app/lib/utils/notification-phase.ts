/**
 * The one toast's phase. `ssr_fallback` is the server-rendered `<p>` that the
 * forms rely on without JavaScript; once hydrated the toast is `shown` or
 * `dismissed`, and `hidden` means there is nothing to show.
 */
export type NotificationPhase =
  | "ssr_fallback"
  | "hidden"
  | "shown"
  | "dismissed";

/**
 * Events are facts about what happened to the notice, not about the control
 * that caused them: a navigation, a new message, a dismissal, or the route
 * asking for the same message again.
 */
export type NotificationEvent =
  | { type: "show" }
  | { type: "dismiss" }
  | { type: "navigate"; pathname: string }
  | { type: "reset" };

export type NotificationState = {
  phase: NotificationPhase;
  /** The pathname the notice belongs to, so a navigation can dismiss it. */
  pathname: string;
};

/**
 * The notification transition table. A navigation dismisses the current
 * notice, a new message shows a fresh one, and a reset re-arms the message that
 * is already there:
 *
 * | state / event   | show    | dismiss   | navigate (same) | navigate (new) | reset  |
 * |-----------------|---------|-----------|-----------------|----------------|--------|
 * | `ssr_fallback`  | `shown` | `hidden`  | `ssr_fallback`  | `hidden`       | `hidden` |
 * | `hidden`        | `shown` | `hidden`  | `hidden`        | `hidden`       | `hidden` |
 * | `shown`         | `shown` | `dismissed` | `shown`         | `dismissed`    | `hidden` |
 * | `dismissed`     | `shown` | `dismissed` | `dismissed`     | `dismissed`    | `hidden` |
 *
 * A dismiss after `shown` is the only way to `dismissed`, and only a `show`
 * brings it back, so a dismissed notice cannot reappear on its own. A
 * navigation to the same pathname is a no-op and returns the same state.
 */
/** The phase a notice falls back to when it is taken off screen. */
function seen(state: NotificationState): NotificationState {
  return {
    ...state,
    phase:
      state.phase === "shown"
        ? "dismissed"
        : state.phase === "ssr_fallback"
          ? "hidden"
          : state.phase,
  };
}

export function notificationReducer(
  state: NotificationState,
  event: NotificationEvent,
): NotificationState {
  switch (event.type) {
    case "show":
      return { ...state, phase: "shown" };

    case "dismiss":
      return seen(state);

    case "reset":
      return { ...state, phase: "hidden" };

    case "navigate": {
      if (event.pathname === state.pathname) return state;

      return seen({ ...state, pathname: event.pathname });
    }
  }
}
