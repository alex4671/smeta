import type { EstimateStatus } from "../estimates/status";

/**
 * Rules for the sales follow-up assistant.
 *
 * The assistant finds estimates the customer opened but never approved or
 * paid, and prepares one plain message for the owner to send. Everything here
 * is pure: the server module only adds database reads and the AI seam, so the
 * selection rules, the reminder budget and the wording can be table-tested.
 *
 * No timing here is a scheduled send. A row is written only after the owner
 * confirms that they sent the message themselves; the product never messages
 * a customer on its own.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Give the customer a day to react before the first nudge. */
export const FOLLOW_UP_MIN_AGE_MS = DAY_MS;

/** One reminder per estimate per week. */
export const FOLLOW_UP_COOLDOWN_MS = 7 * DAY_MS;

/** A third reminder is the last one, even for a very interested customer. */
export const FOLLOW_UP_MAX_REMINDERS = 3;

export const FOLLOW_UP_MESSAGE_MAX = 1_000;

export const FOLLOW_UP_CHANNELS = [
  "whatsapp",
  "telegram",
  "copy",
  "none",
] as const;

export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number];

export const FOLLOW_UP_SOURCES = ["template", "ai"] as const;

export type FollowUpSource = (typeof FOLLOW_UP_SOURCES)[number];

export function isFollowUpChannel(value: unknown): value is FollowUpChannel {
  return (
    typeof value === "string" &&
    (FOLLOW_UP_CHANNELS as readonly string[]).includes(value)
  );
}

export function isFollowUpSource(value: unknown): value is FollowUpSource {
  return (
    typeof value === "string" &&
    (FOLLOW_UP_SOURCES as readonly string[]).includes(value)
  );
}

/** Why a viewed estimate is not offered for a follow-up right now. */
export type FollowUpSkipReason =
  | "not_viewed"
  | "approved"
  | "rejected"
  | "closed"
  | "paid"
  | "too_soon"
  | "cooldown"
  | "limit"
  | "dismissed";

export type FollowUpDecision =
  | {
      eligible: true;
      /** 1 for the first reminder, 2 for the second, at most three. */
      reminderNumber: number;
    }
  | {
      eligible: false;
      reason: FollowUpSkipReason;
      /** Only for cooldown: when the next reminder becomes possible. */
      nextEligibleAt?: Date;
    };

export type FollowUpCandidateInput = {
  status: EstimateStatus;
  /** The first recorded open; null means the link was never used. */
  viewedAt: Date | null;
  /** The latest open, including repeat visits; falls back to viewedAt. */
  lastViewedAt: Date | null;
  /** Settled money already received on the estimate. */
  receivedMinor: number;
  /** When the owner confirmed earlier reminders, oldest first. */
  sentAt: readonly Date[];
  /** The latest "do not remind" action, if any. */
  dismissedAt: Date | null;
  now: Date;
};

/**
 * The one selection rule. Order matters: a closed or rejected estimate is
 * never offered even if it still has a stale open event, and money received
 * means the customer is already in the deal, not a forgotten lead.
 */
export function decideFollowUp(
  input: FollowUpCandidateInput,
): FollowUpDecision {
  const status = input.status;

  if (status === "rejected") {
    return { eligible: false, reason: "rejected" };
  }

  if (
    status === "approved" ||
    status === "in_progress" ||
    status === "completed" ||
    status === "archived"
  ) {
    return { eligible: false, reason: "closed" };
  }

  if (status === "draft") {
    return { eligible: false, reason: "not_viewed" };
  }

  if (input.viewedAt === null) {
    return { eligible: false, reason: "not_viewed" };
  }

  if (input.receivedMinor > 0) {
    return { eligible: false, reason: "paid" };
  }

  const lastViewedAt = input.lastViewedAt ?? input.viewedAt;

  // A dismissal lasts until the customer opens the estimate again.
  if (
    input.dismissedAt !== null &&
    input.dismissedAt.getTime() >= lastViewedAt.getTime()
  ) {
    return { eligible: false, reason: "dismissed" };
  }

  if (input.now.getTime() - input.viewedAt.getTime() < FOLLOW_UP_MIN_AGE_MS) {
    return { eligible: false, reason: "too_soon" };
  }

  if (input.sentAt.length >= FOLLOW_UP_MAX_REMINDERS) {
    return { eligible: false, reason: "limit" };
  }

  const lastSent = input.sentAt.at(-1);

  if (lastSent) {
    const nextEligibleAt = new Date(lastSent.getTime() + FOLLOW_UP_COOLDOWN_MS);

    if (nextEligibleAt.getTime() > input.now.getTime()) {
      return { eligible: false, reason: "cooldown", nextEligibleAt };
    }
  }

  return { eligible: true, reminderNumber: input.sentAt.length + 1 };
}

/** The next possible reminder after a cooldown, for the panel copy. */
export function nextFollowUpAt(sentAt: readonly Date[]): Date | null {
  const lastSent = sentAt.at(-1);

  return lastSent ? new Date(lastSent.getTime() + FOLLOW_UP_COOLDOWN_MS) : null;
}

export type FollowUpMessageInput = {
  clientName: string | null;
  estimateTitle: string;
  objectName: string | null;
  /** Already formatted, e.g. "120 000 ₽". */
  amountLabel: string;
  contractorName: string | null;
  /** A public link, or null when the estimate has no active share link. */
  link: string | null;
};

function clean(value: string): string {
  return value.replace(/s+/gu, " ").trim();
}

/**
 * The deterministic message. It uses only facts the server already holds:
 * the customer's name as written in the estimate, the document title, the
 * object, the client total and the public link. There is no discount, deadline
 * or guarantee in the text, because inventing one would be a promise the
 * contractor never made.
 */
export function buildFollowUpMessage(input: FollowUpMessageInput): string {
  const name = input.clientName?.trim() || null;
  const title = clean(input.estimateTitle) || "смета";
  const object = input.objectName?.trim() || null;
  const amount = clean(input.amountLabel);
  const contractor = input.contractorName?.trim() || null;
  const link = input.link?.trim() || null;

  const greeting = name ? "Здравствуйте, " + name + "!" : "Здравствуйте!";
  const objectPart = object ? " по объекту «" + object + "»" : "";
  const nextStep = link
    ? "Если всё подходит, её можно согласовать по ссылке."
    : "Если всё подходит, напишите — подскажу, как её согласовать.";
  const body =
    "Вы открывали смету «" +
    title +
    "»" +
    objectPart +
    " на " +
    amount +
    ". " +
    nextStep +
    " Если остались вопросы — напишите, объясню, что входит в цену и какие сроки.";

  const paragraphs = [greeting, body];

  if (link) paragraphs.push(link);
  if (contractor) paragraphs.push("С уважением, " + contractor);

  return paragraphs.join("\n\n").slice(0, FOLLOW_UP_MESSAGE_MAX);
}

/**
 * Normalise model output: keep paragraphs, collapse runs of spaces and
 * newlines, and bound the length. A model answer that exceeds the cap is not
 * rejected outright — it is cut to a size a messenger can post.
 */
export function cleanFollowUpMessage(
  value: string,
  max = FOLLOW_UP_MESSAGE_MAX,
): string {
  return value
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t]+/gu, " ")
    .replace(/\n{3,}/gu, "\n\n")
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * A model must not invent links: the real share URL is appended on the server
 * after validation, so a fabricated or shortened link never reaches a customer.
 */
export function removeFollowUpLinks(value: string): string {
  return value
    .replace(/https?:\/\/\S+/giu, "")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/** A phone ready for wa.me: country code first, 10–15 digits. */
export function followUpPhoneDigits(
  phone: string | null | undefined,
): string | null {
  const digits = (phone ?? "").replace(/\D/gu, "");

  if (digits.length === 10) return "7" + digits;
  if (digits.length === 11 && digits.startsWith("8")) {
    return "7" + digits.slice(1);
  }

  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

/** The channel the panel suggests before the owner chooses. */
export function suggestedFollowUpChannel(
  phone: string | null | undefined,
): FollowUpChannel {
  return followUpPhoneDigits(phone) ? "whatsapp" : "copy";
}

export function whatsappFollowUpHref(
  phone: string | null | undefined,
  message: string,
): string | null {
  const digits = followUpPhoneDigits(phone);

  if (!digits) return null;

  return "https://wa.me/" + digits + "?text=" + encodeURIComponent(message);
}

export function telegramFollowUpHref(
  message: string,
  link: string | null,
): string | null {
  if (!link) return null;

  const params = new URLSearchParams({ url: link, text: message });

  return "https://t.me/share/url?" + params.toString();
}
