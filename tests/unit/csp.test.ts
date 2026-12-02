import { describe, expect, it } from "vitest";

import { buildCsp } from "../../app/lib/security/csp";

describe("buildCsp", () => {
  it("puts the nonce on script-src and blocks framing and objects", () => {
    const policy = buildCsp("abc123", { https: false });

    expect(policy).toContain("script-src 'self' 'nonce-abc123'");
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).not.toContain("upgrade-insecure-requests");
  });

  it("allows inline style attributes without loosening scripts", () => {
    const policy = buildCsp("n", { https: false });

    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it("asks for HTTPS upgrades only over TLS", () => {
    expect(buildCsp("n", { https: true })).toContain(
      "upgrade-insecure-requests",
    );
  });
});
