import { afterEach, describe, expect, it } from "vitest";

import {
  isLoopbackAddress,
  normalisePeerAddress,
  parseTrustProxy,
  peerAddress,
  webhookSourceAddress,
} from "../../app/lib/billing/webhook-source.server";

const SPOOFED = "185.71.76.1";

type NodeRequest = Request & {
  runtime?: { node?: { req?: { socket?: { remoteAddress?: string } } } };
};

function withPeer(
  peer: string | undefined,
  headers: Record<string, string> = {},
) {
  const request = new Request("http://localhost/api/webhooks/yookassa", {
    headers,
  }) as NodeRequest;

  request.runtime = { node: { req: { socket: { remoteAddress: peer } } } };

  return request;
}

function forwarded(value: string): Request {
  return new Request("http://localhost/api/webhooks/yookassa", {
    headers: { "x-forwarded-for": value },
  });
}

afterEach(() => {
  delete process.env.TRUST_PROXY;
  delete process.env.AUTH_TRUSTED_PROXY_HOPS;
});

describe("parseTrustProxy", () => {
  it("only accepts an explicit opt-in", () => {
    for (const value of ["1", "true", "TRUE", " yes "]) {
      expect(parseTrustProxy(value)).toBe(true);
    }
  });

  it("treats everything else as off, including a missing value", () => {
    for (const value of [undefined, "", "0", "false", "2", "on"]) {
      expect(parseTrustProxy(value)).toBe(false);
    }
  });
});

describe("peerAddress", () => {
  it("reads the socket address from the srvx Node runtime", () => {
    expect(peerAddress(withPeer("203.0.113.10"))).toBe("203.0.113.10");
  });

  it("distinguishes a non-Node request from a Node request without a socket", () => {
    expect(peerAddress(new Request("http://localhost/"))).toBeUndefined();

    const request = new Request("http://localhost/") as NodeRequest;
    request.runtime = { node: {} };

    expect(peerAddress(request)).toBeNull();
  });
});

describe("normalisePeerAddress", () => {
  it("unwraps an IPv4-mapped IPv6 peer", () => {
    expect(normalisePeerAddress("::ffff:203.0.113.10")).toBe("203.0.113.10");
  });

  it("leaves ordinary IPv4 and IPv6 addresses alone", () => {
    expect(normalisePeerAddress("203.0.113.10")).toBe("203.0.113.10");
    expect(normalisePeerAddress("2a02:5180::1")).toBe("2a02:5180::1");
  });
});

describe("isLoopbackAddress", () => {
  it("accepts IPv4 and IPv6 loopback only", () => {
    for (const address of ["127.0.0.1", "127.10.0.1", "::1"]) {
      expect(isLoopbackAddress(address)).toBe(true);
    }

    for (const address of ["10.0.0.1", "::2", "128.0.0.1", "not-an-ip"]) {
      expect(isLoopbackAddress(address)).toBe(false);
    }
  });
});

describe("webhookSourceAddress", () => {
  it("uses the real peer and ignores a spoofed X-Forwarded-For", () => {
    const request = withPeer("198.51.100.7", { "x-forwarded-for": SPOOFED });

    expect(webhookSourceAddress(request, {})).toBe("198.51.100.7");
  });

  it("uses the forwarded hop only when TRUST_PROXY is explicitly on", () => {
    const request = withPeer("10.0.0.2", {
      "x-forwarded-for": `${SPOOFED}, 203.0.113.10`,
    });

    expect(webhookSourceAddress(request, { TRUST_PROXY: "1" })).toBe(
      "203.0.113.10",
    );
  });

  it("honours AUTH_TRUSTED_PROXY_HOPS when proxying is enabled", () => {
    process.env.AUTH_TRUSTED_PROXY_HOPS = "2";

    const request = withPeer("10.0.0.2", {
      "x-forwarded-for": `${SPOOFED}, 203.0.113.10, 10.0.0.3`,
    });

    expect(webhookSourceAddress(request, { TRUST_PROXY: "1" })).toBe(
      "203.0.113.10",
    );
  });

  it("keeps the forwarded hop for a loopback peer (local proxy/e2e)", () => {
    const request = withPeer("127.0.0.1", {
      "x-forwarded-for": SPOOFED,
    });

    expect(webhookSourceAddress(request, {})).toBe(SPOOFED);
  });

  it("does not trust a forwarded hop from a remote peer", () => {
    const request = withPeer("::ffff:198.51.100.7", {
      "x-forwarded-for": SPOOFED,
    });

    expect(webhookSourceAddress(request, {})).toBe("198.51.100.7");
  });

  it("fails closed when a Node request has no peer address", () => {
    const request = new Request("http://localhost/") as NodeRequest;
    request.runtime = { node: {} };

    expect(webhookSourceAddress(request, {})).toBe("unknown");
  });

  it("keeps the trusted-hop path for non-Node requests such as tests", () => {
    expect(webhookSourceAddress(forwarded(SPOOFED), {})).toBe(SPOOFED);
  });
});
