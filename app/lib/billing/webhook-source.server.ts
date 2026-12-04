import { clientIp } from "../auth/rate-limit.server";

/**
 * The YooKassa notification source check is an IP allowlist, and the provider
 * signs nothing. `clientIp` reads X-Forwarded-For, which srvx trusts because
 * server.js sets `trustProxy: true` so React Router can build https URLs
 * behind TLS termination. Trusting the header for the webhook would let any
 * client that can reach the process choose an allowlisted address.
 *
 * The real TCP peer is therefore the default source. Forwarded headers are
 * read when the operator sets TRUST_PROXY=1 and the deployment really has a
 * proxy that appends or overwrites X-Forwarded-For. A loopback peer is the
 * one exception: it is the local proxy or the Playwright harness, and a local
 * process already has more access than a webhook can grant. A Node request
 * with no socket address is "unknown", which never matches an allowlist entry.
 */

const TRUST_PROXY_VALUES = new Set(["1", "true", "yes"]);

/** Only an explicit opt-in turns on forwarded-header trust. */
export function parseTrustProxy(value: string | undefined): boolean {
  return TRUST_PROXY_VALUES.has(value?.trim().toLowerCase() ?? "");
}

type NodeSocketRequest = {
  runtime?: { node?: { req?: { socket?: { remoteAddress?: unknown } } } };
};

/**
 * The address of the TCP peer. `undefined` means this Request did not come
 * from the srvx Node adapter (a unit test or another adapter); `null` means
 * the adapter is present but did not expose a socket, which must fail closed.
 */
export function peerAddress(request: Request): string | null | undefined {
  const runtime = (request as unknown as NodeSocketRequest).runtime;

  if (runtime === undefined) return undefined;

  const address = runtime.node?.req?.socket?.remoteAddress;

  return typeof address === "string" && address.trim() ? address.trim() : null;
}

/** srvx reports IPv4 peers as ::ffff:a.b.c.d on a dual-stack socket. */
export function normalisePeerAddress(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);

  return mapped ? mapped[1] : address;
}

/** The local proxy or the test harness; not a remote client. */
export function isLoopbackAddress(address: string): boolean {
  return address === "::1" || /^127(?:\.\d{1,3}){3}$/.test(address);
}

/**
 * The address the allowlist is checked against.
 *
 * With TRUST_PROXY unset the peer is the socket address (a loopback peer
 * keeps the local proxy/test path), so a directly reachable process cannot
 * be spoofed with X-Forwarded-For. With it set the
 * existing trusted-hop logic applies (AUTH_TRUSTED_PROXY_HOPS controls the
 * hop). A request without a Node socket is a non-production adapter or a
 * test; those cannot prove a kernel peer, so they keep the explicit
 * simulation path and the caller still applies the allowlist.
 */
export function webhookSourceAddress(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (parseTrustProxy(env.TRUST_PROXY)) return clientIp(request);

  const peer = peerAddress(request);

  if (peer === undefined) return clientIp(request);
  if (peer === null) return "unknown";

  const address = normalisePeerAddress(peer);

  // A loopback request is the local proxy (or the e2e server); keep the
  // trusted-hop path so a local proxy that appends X-Forwarded-For works
  // without a flag, as the existing webhook harness assumes.
  if (isLoopbackAddress(address)) return clientIp(request);

  return address;
}
