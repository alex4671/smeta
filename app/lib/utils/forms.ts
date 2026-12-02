/**
 * The navigation fields these helpers need. `useNavigation()` returns a
 * slightly narrower type than `Navigation`, so accept the shape rather than
 * the full framework type.
 */
export type SubmissionState = {
  state: "idle" | "loading" | "submitting";
  formAction?: string | undefined;
  formData?: FormData | null;
  /** The route a loading navigation is opening; `useNavigation()` provides it. */
  location?: { pathname: string } | null;
};

/** The form a page is asking about: its route and, on a multi-form page, its intent. */
export type SubmissionTarget = { path: string; intent?: string };

/**
 * What a page is doing right now. `useNavigation()` reports the app-wide
 * navigation, so a page has to scope the answer to its own route or its own
 * form before it lights a button.
 */
export type SubmissionPhase =
  | { phase: "idle" }
  | { phase: "submitting"; path: string; intent: string | null }
  | { phase: "loading"; path: string };

/**
 * The phase of `target`'s form: idle, posting, or — for a target without an
 * intent — loading its page.
 *
 * A submission is scoped by its form action, because `state === "submitting"`
 * alone cannot tell two forms apart; adding a second form to a page would light
 * every submit button. A page that posts several intents to one route also
 * scopes by the `intent` field, so only the button that was pressed spins.
 *
 * A loading navigation carries no form data, so loading is scoped by the page
 * it is opening and is never reported for an intent-scoped target.
 */
export function submissionPhase(
  navigation: SubmissionState,
  target: SubmissionTarget,
): SubmissionPhase {
  if (navigation.state === "loading") {
    if (
      target.intent !== undefined ||
      navigation.location?.pathname !== target.path
    ) {
      return { phase: "idle" };
    }

    return { phase: "loading", path: target.path };
  }

  if (
    navigation.state !== "submitting" ||
    navigation.formAction === undefined
  ) {
    return { phase: "idle" };
  }

  if (
    new URL(navigation.formAction, "http://localhost").pathname !== target.path
  ) {
    return { phase: "idle" };
  }

  const submitted = navigation.formData?.get("intent") ?? null;
  const intent = submitted === null ? null : String(submitted);

  if (target.intent !== undefined && intent !== target.intent) {
    return { phase: "idle" };
  }

  return { phase: "submitting", path: target.path, intent };
}

/**
 * Whether the in-flight submission is the form posting to `path`.
 *
 * Kept as a thin wrapper so single-form pages keep reading the boolean they
 * always did; the phase above is the one source of truth.
 */
export function isSubmittingTo(
  navigation: SubmissionState,
  path: string,
): boolean {
  return submissionPhase(navigation, { path }).phase === "submitting";
}

/**
 * The same check narrowed to one form on a page that posts several intents to
 * the same route (the account page). Without the intent, every button would
 * spin whenever any one of them was submitted.
 */
export function isSubmittingIntent(
  navigation: SubmissionState,
  path: string,
  intent: string,
): boolean {
  return submissionPhase(navigation, { path, intent }).phase === "submitting";
}
