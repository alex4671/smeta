import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  notificationReducer,
  type NotificationEvent,
  type NotificationPhase,
  type NotificationState,
} from "../../app/lib/utils/notification-phase";

/**
 * The notification phase names what the one toast is doing: the server-rendered
 * no-script fallback, hidden, shown, or dismissed. The reducer is the single
 * transition table the component runs, so navigation, a new message and a
 * repeated one all go through the same rules instead of effect ordering.
 */

const PHASES: NotificationPhase[] = [
  "ssr_fallback",
  "hidden",
  "shown",
  "dismissed",
];

function state(
  phase: NotificationPhase,
  pathname = "/login",
): NotificationState {
  return { phase, pathname };
}

function replay(
  initial: NotificationState,
  events: NotificationEvent[],
): NotificationState {
  return events.reduce(notificationReducer, initial);
}

type Row = {
  name: string;
  phase: NotificationPhase;
  event: NotificationEvent;
  expected: NotificationPhase;
  pathname?: string;
};

const TABLE: Row[] = [
  {
    name: "ssr_fallback shows",
    phase: "ssr_fallback",
    event: { type: "show" },
    expected: "shown",
  },
  {
    name: "ssr_fallback dismisses to hidden",
    phase: "ssr_fallback",
    event: { type: "dismiss" },
    expected: "hidden",
  },
  {
    name: "ssr_fallback keeps the fallback on a same-path navigate",
    phase: "ssr_fallback",
    event: { type: "navigate", pathname: "/login" },
    expected: "ssr_fallback",
  },
  {
    name: "ssr_fallback hides on a new path",
    phase: "ssr_fallback",
    event: { type: "navigate", pathname: "/dashboard" },
    expected: "hidden",
    pathname: "/dashboard",
  },
  {
    name: "ssr_fallback resets to hidden",
    phase: "ssr_fallback",
    event: { type: "reset" },
    expected: "hidden",
  },
  {
    name: "hidden shows",
    phase: "hidden",
    event: { type: "show" },
    expected: "shown",
  },
  {
    name: "hidden stays hidden on dismiss",
    phase: "hidden",
    event: { type: "dismiss" },
    expected: "hidden",
  },
  {
    name: "hidden stays hidden on a same-path navigate",
    phase: "hidden",
    event: { type: "navigate", pathname: "/login" },
    expected: "hidden",
  },
  {
    name: "hidden stays hidden on a new path",
    phase: "hidden",
    event: { type: "navigate", pathname: "/dashboard" },
    expected: "hidden",
    pathname: "/dashboard",
  },
  {
    name: "hidden resets to hidden",
    phase: "hidden",
    event: { type: "reset" },
    expected: "hidden",
  },
  {
    name: "shown stays shown on a repeat show",
    phase: "shown",
    event: { type: "show" },
    expected: "shown",
  },
  {
    name: "shown becomes dismissed when dismissed",
    phase: "shown",
    event: { type: "dismiss" },
    expected: "dismissed",
  },
  {
    name: "shown stays shown on a same-path navigate",
    phase: "shown",
    event: { type: "navigate", pathname: "/login" },
    expected: "shown",
  },
  {
    name: "shown is dismissed by navigation",
    phase: "shown",
    event: { type: "navigate", pathname: "/dashboard" },
    expected: "dismissed",
    pathname: "/dashboard",
  },
  {
    name: "shown resets to hidden",
    phase: "shown",
    event: { type: "reset" },
    expected: "hidden",
  },
  {
    name: "dismissed shows again",
    phase: "dismissed",
    event: { type: "show" },
    expected: "shown",
  },
  {
    name: "dismissed stays dismissed on dismiss",
    phase: "dismissed",
    event: { type: "dismiss" },
    expected: "dismissed",
  },
  {
    name: "dismissed stays dismissed on a same-path navigate",
    phase: "dismissed",
    event: { type: "navigate", pathname: "/login" },
    expected: "dismissed",
  },
  {
    name: "dismissed stays dismissed on a new path",
    phase: "dismissed",
    event: { type: "navigate", pathname: "/dashboard" },
    expected: "dismissed",
    pathname: "/dashboard",
  },
  {
    name: "dismissed resets to hidden",
    phase: "dismissed",
    event: { type: "reset" },
    expected: "hidden",
  },
];

describe("notificationReducer", () => {
  it.each(TABLE)("$name", ({ phase, event, expected, pathname }) => {
    const next = notificationReducer(state(phase), event);

    expect(next.phase).toBe(expected);
    expect(next.pathname).toBe(pathname ?? "/login");
  });

  it("keeps a navigating notice for a new message raised in the same commit", () => {
    const next = replay(state("shown"), [
      { type: "navigate", pathname: "/dashboard" },
      { type: "show" },
    ]);

    expect(next).toEqual({ phase: "shown", pathname: "/dashboard" });
  });

  it("dismisses the notice even when no message follows the navigation", () => {
    const next = replay(state("shown"), [
      { type: "navigate", pathname: "/dashboard" },
    ]);

    expect(next).toEqual({ phase: "dismissed", pathname: "/dashboard" });
  });

  it("re-shows the same message after a reset trigger", () => {
    const next = replay(state("shown"), [{ type: "reset" }, { type: "show" }]);

    expect(next.phase).toBe("shown");
  });

  it("never leaves the message shown on a reset alone", () => {
    expect(notificationReducer(state("shown"), { type: "reset" })).toEqual({
      phase: "hidden",
      pathname: "/login",
    });
  });
});

describe("notificationReducer invariants", () => {
  const phaseArb = fc.constantFrom(...PHASES);
  const pathArb = fc.constantFrom("/login", "/dashboard", "/account");
  const eventArb: fc.Arbitrary<NotificationEvent> = fc.oneof(
    fc.constant<NotificationEvent>({ type: "show" }),
    fc.constant<NotificationEvent>({ type: "dismiss" }),
    fc.constant<NotificationEvent>({ type: "reset" }),
    fc.record({ type: fc.constant("navigate" as const), pathname: pathArb }),
  );

  it("dismissed never returns to shown without a show", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant<NotificationEvent>({ type: "dismiss" }),
          fc.constant<NotificationEvent>({ type: "reset" }),
          fc.record({
            type: fc.constant("navigate" as const),
            pathname: pathArb,
          }),
        ),
        (event) => {
          expect(notificationReducer(state("dismissed"), event).phase).not.toBe(
            "shown",
          );
        },
      ),
    );
  });

  it("treats a navigation to the same pathname as no change", () => {
    fc.assert(
      fc.property(phaseArb, pathArb, (phase, pathname) => {
        const current = state(phase, pathname);
        const next = notificationReducer(current, {
          type: "navigate",
          pathname,
        });

        expect(next).toBe(current);
        expect(next.phase).toBe(phase);
      }),
    );
  });

  it("records the destination of a navigation to a new pathname", () => {
    fc.assert(
      fc.property(phaseArb, pathArb, (phase, pathname) => {
        const next = notificationReducer(state(phase, "/login"), {
          type: "navigate",
          pathname,
        });

        expect(next.pathname).toBe(pathname);
      }),
    );
  });

  it("always answers with a member of the phase union", () => {
    fc.assert(
      fc.property(phaseArb, pathArb, eventArb, (phase, pathname, event) => {
        const next = notificationReducer(state(phase, pathname), event);

        expect(PHASES).toContain(next.phase);
      }),
    );
  });
});
