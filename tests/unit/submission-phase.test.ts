import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  isSubmittingIntent,
  isSubmittingTo,
  submissionPhase,
  type SubmissionState,
} from "../../app/lib/utils/forms";

/**
 * The submission phase names what a page is doing: idle, posting one of its
 * forms, or loading the page the visitor asked for. Every route used to derive
 * it from two booleans; the phase keeps the same answers and adds the intent
 * needed on a page that posts several forms to one route.
 */

const PATHS = [
  "/login",
  "/signup",
  "/account",
  "/billing",
  "/forgot-password",
  "/reset-password",
  "/api/logout",
];

function navigation(overrides: Partial<SubmissionState>): SubmissionState {
  return {
    state: "idle",
    formAction: undefined,
    formData: null,
    location: undefined,
    ...overrides,
  };
}

function withIntent(intent: string | null): FormData {
  const formData = new FormData();

  if (intent !== null) formData.set("intent", intent);

  return formData;
}

describe("submissionPhase", () => {
  it("is idle when nothing is being submitted", () => {
    expect(
      submissionPhase(navigation({ state: "idle" }), { path: "/login" }),
    ).toEqual({ phase: "idle" });
  });

  it("ignores a submission to another route", () => {
    expect(
      submissionPhase(
        navigation({
          state: "submitting",
          formAction: "/account",
          formData: withIntent("profile"),
        }),
        { path: "/login" },
      ),
    ).toEqual({ phase: "idle" });
  });

  it("ignores a submission without a form action", () => {
    expect(
      submissionPhase(
        navigation({ state: "submitting", formAction: undefined }),
        { path: "/login" },
      ),
    ).toEqual({ phase: "idle" });
  });

  it("reports a submission to the target route", () => {
    expect(
      submissionPhase(
        navigation({ state: "submitting", formAction: "/login" }),
        { path: "/login" },
      ),
    ).toEqual({ phase: "submitting", path: "/login", intent: null });
  });

  it("reads the path from a full form action URL", () => {
    expect(
      submissionPhase(
        navigation({
          state: "submitting",
          formAction: "http://localhost/account?tab=profile",
        }),
        { path: "/account" },
      ),
    ).toEqual({ phase: "submitting", path: "/account", intent: null });
  });

  it("carries the intent a multi-form page submitted", () => {
    expect(
      submissionPhase(
        navigation({
          state: "submitting",
          formAction: "/account",
          formData: withIntent("password"),
        }),
        { path: "/account", intent: "password" },
      ),
    ).toEqual({ phase: "submitting", path: "/account", intent: "password" });
  });

  it("stays idle when a different intent is in flight", () => {
    expect(
      submissionPhase(
        navigation({
          state: "submitting",
          formAction: "/account",
          formData: withIntent("password"),
        }),
        { path: "/account", intent: "profile" },
      ),
    ).toEqual({ phase: "idle" });
  });

  it("reports loading for the page the visitor is opening", () => {
    expect(
      submissionPhase(
        navigation({
          state: "loading",
          location: { pathname: "/account" },
        }),
        { path: "/account" },
      ),
    ).toEqual({ phase: "loading", path: "/account" });
  });

  it("ignores a loading navigation for another page", () => {
    expect(
      submissionPhase(
        navigation({
          state: "loading",
          location: { pathname: "/billing" },
        }),
        { path: "/account" },
      ),
    ).toEqual({ phase: "idle" });
  });

  it("ignores loading when the navigation carries no location", () => {
    expect(
      submissionPhase(navigation({ state: "loading" }), { path: "/account" }),
    ).toEqual({ phase: "idle" });
  });

  it("never reports loading for an intent-scoped target", () => {
    expect(
      submissionPhase(
        navigation({
          state: "loading",
          location: { pathname: "/account" },
        }),
        { path: "/account", intent: "profile" },
      ),
    ).toEqual({ phase: "idle" });
  });
});

describe("submissionPhase invariants", () => {
  const pathArb = fc.constantFrom(...PATHS);
  const stateArb = fc.constantFrom<SubmissionState["state"]>(
    "idle",
    "loading",
    "submitting",
  );
  const formActionArb = fc.option(
    fc.constantFrom(...PATHS, "http://localhost/account?tab=profile"),
    { nil: undefined },
  );
  const intentArb = fc.option(
    fc.constantFrom("profile", "password", "delete", "resend-verification"),
    { nil: null },
  );
  const locationArb = fc.option(fc.record({ pathname: pathArb }), {
    nil: undefined,
  });

  const navigationArb: fc.Arbitrary<SubmissionState> = fc
    .record({
      state: stateArb,
      formAction: formActionArb,
      intent: intentArb,
      location: locationArb,
    })
    .map(({ intent, ...fields }) => ({
      ...fields,
      formData: withIntent(intent),
    }));

  it("always answers with a member of the phase union", () => {
    fc.assert(
      fc.property(navigationArb, pathArb, (state, path) => {
        const phase = submissionPhase(state, { path });

        expect(["idle", "submitting", "loading"]).toContain(phase.phase);
      }),
    );
  });

  it("keeps isSubmittingTo equivalent to the submitting phase", () => {
    fc.assert(
      fc.property(navigationArb, pathArb, (state, path) => {
        expect(isSubmittingTo(state, path)).toBe(
          submissionPhase(state, { path }).phase === "submitting",
        );
      }),
    );
  });

  it("keeps isSubmittingIntent equivalent to the intent-scoped phase", () => {
    fc.assert(
      fc.property(
        navigationArb,
        pathArb,
        fc.constantFrom("profile", "password", "delete", "resend-verification"),
        (state, path, intent) => {
          expect(isSubmittingIntent(state, path, intent)).toBe(
            submissionPhase(state, { path, intent }).phase === "submitting",
          );
        },
      ),
    );
  });
});
