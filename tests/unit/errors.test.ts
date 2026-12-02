import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { getErrorDetails } from "../../app/lib/utils/errors";

/**
 * Property tests for the ErrorBoundary translation.
 *
 * These assert things that must hold for *every* input, which is where the
 * agent-visible bugs usually live: an empty details string, a stack leaking
 * into production, a status code that stops being reported.
 */

function routeError(status: number, statusText: string) {
  return { status, statusText, data: null, internal: true };
}

describe("getErrorDetails", () => {
  it("always renders a non-empty details line", () => {
    fc.assert(
      fc.property(fc.anything(), fc.boolean(), (error, dev) => {
        const result = getErrorDetails(error, { dev });
        expect(result.details.trim().length).toBeGreaterThan(0);
        expect(result.message.trim().length).toBeGreaterThan(0);
      }),
    );
  });

  it("maps every 404 to the same message, whatever the statusText", () => {
    fc.assert(
      fc.property(fc.string(), (statusText) => {
        const result = getErrorDetails(routeError(404, statusText));
        expect(result.message).toBe("404");
        expect(result.details).toBe("Запрошенная страница не найдена.");
      }),
    );
  });

  it("surfaces the statusText of every non-404 route error", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 400, max: 599 }).filter((status) => status !== 404),
        fc.string({ minLength: 1 }).filter((text) => text.trim().length > 0),
        (status, statusText) => {
          expect(getErrorDetails(routeError(status, statusText)).details).toBe(
            statusText,
          );
        },
      ),
    );
  });

  it("shows stack traces only for real errors in dev", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (message) => {
        const error = new Error(message);

        const dev = getErrorDetails(error, { dev: true });
        expect(dev.details).toBe(message);
        expect(dev.stack).toBeDefined();

        const production = getErrorDetails(error, { dev: false });
        expect(production.details).toBe("Произошла непредвиденная ошибка.");
        expect(production.stack).toBeUndefined();
      }),
    );
  });

  it("never leaks an arbitrary thrown value into production", () => {
    fc.assert(
      fc.property(
        fc.anything().filter((value) => !(value instanceof Error)),
        (thrown) => {
          expect(getErrorDetails(thrown, { dev: false }).details).toBe(
            "Произошла непредвиденная ошибка.",
          );
        },
      ),
    );
  });
});
