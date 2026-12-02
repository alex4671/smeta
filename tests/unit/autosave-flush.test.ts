import { describe, expect, it } from "vitest";

import { shouldFlushOnUnload } from "../../app/hooks/useAutosave";

const CLEAN = {
  dirty: false,
  pending: false,
  inFlight: false,
  version: 0,
  submittedVersion: 0,
  flushedVersion: 0,
};

describe("autosave flush on unload", () => {
  it("flushes a debounce that has not fired yet", () => {
    expect(
      shouldFlushOnUnload({ ...CLEAN, dirty: true, pending: true, version: 1 }),
    ).toBe(true);
  });

  it("does not repeat a save already in flight for the same values", () => {
    expect(
      shouldFlushOnUnload({
        ...CLEAN,
        dirty: true,
        inFlight: true,
        version: 1,
        submittedVersion: 1,
      }),
    ).toBe(false);
  });

  it("flushes a newer edit queued behind an in-flight save", () => {
    expect(
      shouldFlushOnUnload({
        ...CLEAN,
        dirty: true,
        pending: true,
        inFlight: true,
        version: 2,
        submittedVersion: 1,
      }),
    ).toBe(true);
  });

  it("does not send a clean form or the same version twice", () => {
    expect(shouldFlushOnUnload(CLEAN)).toBe(false);
    expect(
      shouldFlushOnUnload({
        ...CLEAN,
        dirty: true,
        version: 1,
        submittedVersion: 1,
        flushedVersion: 1,
      }),
    ).toBe(false);
  });

  it("retries a failed save", () => {
    expect(
      shouldFlushOnUnload({
        ...CLEAN,
        dirty: true,
        version: 1,
        submittedVersion: 1,
      }),
    ).toBe(true);
  });
});
