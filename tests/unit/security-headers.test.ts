import { describe, expect, it } from "vitest";

import { applySecurityHeaders } from "../../app/lib/security/headers";

describe("applySecurityHeaders", () => {
  it("sets the baseline headers on plain HTTP", () => {
    const headers = applySecurityHeaders(new Headers(), { https: false });

    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headers.get("permissions-policy")).toContain("camera=()");
    expect(headers.get("permissions-policy")).toContain("geolocation=()");
    expect(headers.get("strict-transport-security")).toBeNull();
  });

  it("lets the page itself use the microphone for dictation", () => {
    const headers = applySecurityHeaders(new Headers(), { https: true });

    // `microphone=()` blocks the voice button and hides the permission from
    // the browser's site settings, so the page could never ask for it.
    expect(headers.get("permissions-policy")).toContain("microphone=(self)");
    expect(headers.get("permissions-policy")).not.toContain("microphone=()");
  });

  it("adds HSTS only when the request is HTTPS", () => {
    const headers = applySecurityHeaders(new Headers(), { https: true });

    expect(headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });
});
