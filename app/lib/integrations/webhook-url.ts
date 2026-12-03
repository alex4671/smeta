/**
 * Validation for a user-supplied outbound URL.
 *
 * This is a first line, not a full SSRF defence: DNS can still resolve a
 * public name to a private address, and a redirect can leave the allow-list.
 * The honest model is to run outbound webhooks behind an egress proxy or a
 * network policy that refuses the private ranges. This module blocks the
 * obvious mistakes and the literal private hosts so the common case is safe,
 * and docs/integrations.md says so.
 */

export const WEBHOOK_URL_MAX = 500;

const PRIVATE_V4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-2]\d)\./,
];

export type WebhookUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

/** True for a literal private/loopback hostname; a public DNS name is not checked. */
export function isPrivateWebhookHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host === "::1" || host === "::") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  if (host.startsWith("fe80:")) return true;

  return PRIVATE_V4.some((pattern) => pattern.test(host));
}

export function parseWebhookUrl(input: unknown): WebhookUrlResult {
  if (typeof input !== "string") {
    return { ok: false, error: "Укажите адрес webhook." };
  }

  const raw = input.trim();

  if (raw.length === 0) {
    return { ok: false, error: "Укажите адрес webhook." };
  }

  if (raw.length > WEBHOOK_URL_MAX) {
    return { ok: false, error: "Адрес webhook слишком длинный." };
  }

  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "Адрес webhook должен быть полным URL." };
  }

  if (url.protocol !== "https:") {
    return { ok: false, error: "Webhook должен использовать https." };
  }

  if (url.username.length > 0 || url.password.length > 0) {
    return { ok: false, error: "Логин и пароль в адресе не поддерживаются." };
  }

  if (url.hash.length > 0) {
    return { ok: false, error: "Фрагмент в адресе не поддерживается." };
  }

  if (isPrivateWebhookHost(url.hostname)) {
    return {
      ok: false,
      error: "Адрес указывает на локальную или внутреннюю сеть.",
    };
  }

  return { ok: true, url: url.toString() };
}
