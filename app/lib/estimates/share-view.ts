/**
 * The public-link rules that do not need a database: the expiry choices the
 * editor offers, the server-side conversion from a choice to a timestamp, and
 * the small labels the owner reads. Keeping them pure lets the action, the
 * panel and the unit tests agree on one set of numbers.
 */

export type ShareLinkExpiryChoice = {
  value: string;
  label: string;
  /** Null means the link never expires on its own. */
  days: number | null;
};

export const SHARE_LINK_EXPIRY_CHOICES: readonly ShareLinkExpiryChoice[] = [
  { value: "7", label: "7 дней", days: 7 },
  { value: "30", label: "30 дней", days: 30 },
  { value: "90", label: "90 дней", days: 90 },
  { value: "never", label: "Бессрочно", days: null },
];

/** A new link lasts a month unless the owner chooses otherwise. */
export const DEFAULT_SHARE_LINK_EXPIRY = "30";

const DAY_MS = 24 * 60 * 60 * 1000;

export type ShareLinkExpiryInput =
  | { ok: true; days: number | null }
  | { ok: false; error: string };

/**
 * Read the form's expiry choice. A missing field keeps the default so a
 * no-JS form and an older client both create a link instead of failing.
 */
export function parseShareLinkExpiry(
  raw: FormDataEntryValue | null | undefined,
): ShareLinkExpiryInput {
  const value =
    typeof raw === "string" && raw.trim().length > 0
      ? raw.trim()
      : DEFAULT_SHARE_LINK_EXPIRY;
  const choice = SHARE_LINK_EXPIRY_CHOICES.find(
    (entry) => entry.value === value,
  );

  if (!choice) {
    return { ok: false, error: "Выберите срок действия ссылки." };
  }

  return { ok: true, days: choice.days };
}

/** The timestamp stored on the row. Null is a link with no expiry. */
export function resolveShareLinkExpiry(
  days: number | null,
  now: Date = new Date(),
): Date | null {
  if (days === null) return null;

  return new Date(now.getTime() + days * DAY_MS);
}

/**
 * "1 раз", "2 раза", "5 раз" — the count is the event total, so the word has
 * to agree with it. The 11–14 range takes the plural form even though its last
 * digit looks singular.
 */
export function formatShareViewCount(count: number): string {
  const absolute = Math.abs(Math.trunc(count));
  const lastTwo = absolute % 100;
  const last = absolute % 10;
  const word =
    last === 1 && lastTwo !== 11
      ? "раз"
      : last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)
        ? "раза"
        : "раз";

  return absolute + " " + word;
}

/** Keep a header-sized value bounded before it reaches a column. */
export function boundedShareText(
  value: string | null | undefined,
  max = 512,
): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  return trimmed.length === 0 ? null : trimmed.slice(0, max);
}
