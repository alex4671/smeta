/**
 * Custom-domain rules. A domain is stored as a lower-case hostname without a
 * scheme, path or port. The same normalisation is used when a saved domain is
 * compared with a request's Host header, so a certificate, a proxy and this
 * module cannot disagree about what "the same host" means.
 *
 * Ownership is proven by one explicit check: a DNS TXT record or a file under
 * `.well-known`. There is no background DNS automation; the settings page
 * shows exactly what to publish and the owner presses "check".
 */

export const CUSTOM_DOMAIN_MAX = 253;
export const DOMAIN_VERIFICATION_TOKEN_PREFIX = "smeta-verify-";
export const DOMAIN_VERIFICATION_FILE = "/.well-known/smeta-verification.txt";

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const LOCAL_HOST = /^localhost$/i;
const LOCAL_SUFFIX = /.localhost$/i;

export type DomainValidation =
  | { ok: true; domain: string }
  | { ok: false; error: string };

function invalid(message: string): DomainValidation {
  return { ok: false, error: message };
}

/**
 * Accepts "example.com", "Example.COM.", "www.example.com" and a pasted
 * "https://example.com/" for a visitor's convenience. A port, a path, a query
 * or credentials are refused: a custom domain is a hostname, not a URL.
 */
export function normalizeCustomDomain(raw: string): DomainValidation {
  let value = raw.trim();

  if (value.length === 0) return invalid("Укажите домен, например master.ru.");

  let hadScheme = false;

  if (/^https?:\/\//i.test(value)) {
    hadScheme = true;

    let url: URL;

    try {
      url = new URL(value);
    } catch {
      return invalid("Не удалось разобрать адрес. Укажите домен без пути.");
    }

    if (url.pathname !== "/" || url.search || url.hash || url.username) {
      return invalid("Укажите только домен без пути, параметров и логина.");
    }

    value = url.host;
  }

  if (!hadScheme && /[/?#@]/.test(value)) {
    return invalid("Укажите только домен, без пути и параметров.");
  }

  // A colon is a port or an IPv6 literal; neither is a custom hostname here.
  if (value.includes(":")) {
    return invalid("Укажите домен без порта.");
  }

  value = value.replace(/\.$/, "").toLowerCase();

  if (value.length === 0) return invalid("Укажите домен, например master.ru.");

  if (value.length > CUSTOM_DOMAIN_MAX) {
    return invalid("Домен не длиннее " + CUSTOM_DOMAIN_MAX + " символов.");
  }

  const labels = value.split(".");

  if (labels.some((label) => label.length === 0 || !LABEL.test(label))) {
    return invalid("Домен содержит недопустимые символы.");
  }

  const local = LOCAL_HOST.test(value) || LOCAL_SUFFIX.test(value);

  if (!local && labels.length < 2) {
    return invalid("Укажите домен с зоной, например master.ru.");
  }

  if (!local && (labels.at(-1)?.length ?? 0) < 2) {
    return invalid("Зона домена слишком короткая.");
  }

  return { ok: true, domain: value };
}

/** A Host header without its port, lower-case and without a trailing dot. */
export function normalizeHost(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;

  let value = raw.trim().toLowerCase();

  if (value.length === 0) return null;

  // A single colon is a port. More than one is an IPv6 literal, which this
  // feature does not claim; rejecting it is safer than mis-parsing it.
  const colon = value.indexOf(":");

  if (colon !== -1) {
    if (value.indexOf(":", colon + 1) !== -1) return null;

    value = value.slice(0, colon);
  }

  value = value.replace(/\.$/, "");

  if (value.length === 0 || value.length > CUSTOM_DOMAIN_MAX) return null;

  return value;
}

/** A domain also answers at the other common apex/www spelling. */
export function domainAliases(domain: string): string[] {
  if (domain.startsWith("www.")) {
    return [domain, domain.slice(4)];
  }

  if (LOCAL_HOST.test(domain) || LOCAL_SUFFIX.test(domain)) {
    return [domain];
  }

  return [domain, "www." + domain];
}

/** Does this request Host belong to the saved custom domain? */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const normalizedHost = normalizeHost(host);
  const normalized = normalizeCustomDomain(domain);

  if (!normalizedHost || !normalized.ok) return false;

  return domainAliases(normalized.domain).includes(normalizedHost);
}

export type DomainInstructions = {
  dnsRecordType: "TXT";
  dnsRecordName: string;
  dnsRecordValue: string;
  fileUrl: string;
  filePath: string;
};

/** Exactly what the owner has to publish, for the settings screen. */
export function domainVerificationInstructions(
  domain: string,
  token: string,
): DomainInstructions {
  const scheme =
    LOCAL_HOST.test(domain) || LOCAL_SUFFIX.test(domain) ? "http" : "https";

  return {
    dnsRecordType: "TXT",
    dnsRecordName: "_smeta." + domain,
    dnsRecordValue: token,
    fileUrl: scheme + "://" + domain + DOMAIN_VERIFICATION_FILE,
    filePath: DOMAIN_VERIFICATION_FILE,
  };
}

/** A proof token cannot be guessed; the server creates it from random bytes. */
export function isVerificationToken(value: string): boolean {
  return new RegExp(
    "^" + DOMAIN_VERIFICATION_TOKEN_PREFIX + "[0-9a-f]{32}$",
  ).test(value);
}

/** The value a DNS answer or a file must carry, compared without whitespace. */
export function proofMatches(answer: string, token: string): boolean {
  return answer.trim() === token;
}
