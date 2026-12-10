import type { ParseResult } from "../estimates/inputs";
import {
  normalizeEstimateStatus,
  type EstimateStatus,
} from "../estimates/status";

/**
 * Client and object rules that do not touch the database.
 *
 * A client and an object are first-class records owned by one contractor. An
 * estimate links to them but keeps its own text snapshot, so an old document
 * never changes when a card is renamed. Duplicate names are never merged
 * automatically: the UI only warns, because two "Иван" rows may be two people
 * and the owner has to decide.
 */

export const CLIENT_NAME_MAX = 200;
export const CLIENT_PHONE_MAX = 40;
export const CLIENT_NOTE_MAX = 2000;
export const CLIENT_NEXT_ACTION_MAX = 300;
export const OBJECT_NAME_MAX = 200;
export const OBJECT_ADDRESS_MAX = 300;
export const OBJECT_NOTE_MAX = 2000;

/**
 * The phases whose estimate total is owed by the customer. A draft has not
 * been sent, a completed job is closed, a rejected or archived document is not
 * a debt, and an unknown stored value reads as a draft through the same
 * normalizer the list uses.
 */
export const OPEN_ESTIMATE_STATUSES: readonly EstimateStatus[] = [
  "sent",
  "viewed",
  "approved",
  "in_progress",
];

export function isOpenEstimateStatus(status: unknown): boolean {
  return OPEN_ESTIMATE_STATUSES.includes(normalizeEstimateStatus(status));
}

/** Payments do not exist yet (ticket 17); the debt is the open estimate sum. */
export const RECORDED_PAYMENTS_MINOR = 0;

/**
 * The interim debt rule: the totals of open estimates minus recorded
 * payments. Until the payment table lands, the subtraction is a no-op and the
 * card says so. A negative result is a credit, shown as zero debt.
 */
export function clientDebtMinor(
  estimates: readonly { status: unknown; totalMinor: number }[],
  paymentsMinor = RECORDED_PAYMENTS_MINOR,
): number {
  let total = 0;

  for (const entry of estimates) {
    if (!isOpenEstimateStatus(entry.status)) continue;

    total += entry.totalMinor;

    if (!Number.isSafeInteger(total)) {
      throw new Error("Client debt is outside the safe integer range.");
    }
  }

  return Math.max(0, total - paymentsMinor);
}

/**
 * The debt of one estimate after real payments: only an open estimate is
 * owed, and a payment on it reduces the debt but never turns another
 * estimate's debt into a credit. A negative per-estimate result is clamped.
 */
export function estimateDebtMinor(entry: {
  status: unknown;
  totalMinor: number;
  receivedMinor?: number;
}): number {
  if (!isOpenEstimateStatus(entry.status)) return 0;

  const received = entry.receivedMinor ?? 0;
  const total = entry.totalMinor - received;

  if (!Number.isSafeInteger(total)) {
    throw new Error("Client debt is outside the safe integer range.");
  }

  return Math.max(0, total);
}

/** The card debt: the per-estimate debts summed, never an overpaid credit. */
export function openDebtMinor(
  entries: readonly {
    status: unknown;
    totalMinor: number;
    receivedMinor?: number;
  }[],
): number {
  let total = 0;

  for (const entry of entries) {
    total += estimateDebtMinor(entry);

    if (!Number.isSafeInteger(total)) {
      throw new Error("Client debt is outside the safe integer range.");
    }
  }

  return total;
}

/** Trim, collapse inner spacing and fold case: the duplicate-name key. */
export function normalizeClientName(name: string): string {
  return name.trim().replace(/\s+/gu, " ").toLowerCase();
}

export type NamedRecord = { id: string; name: string };

/** Every group of two or more cards whose names fold to the same key. */
export function duplicateNameGroups<T extends NamedRecord>(
  rows: readonly T[],
): T[][] {
  const groups = new Map<string, T[]>();

  for (const row of rows) {
    const key = normalizeClientName(row.name);

    if (key.length === 0) continue;

    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  return [...groups.values()].filter((group) => group.length > 1);
}

/** Whether a name is already used by another card; exceptId is the card edited. */
export function hasDuplicateName(
  rows: readonly NamedRecord[],
  name: string,
  exceptId?: string,
): boolean {
  const key = normalizeClientName(name);

  if (key.length === 0) return false;

  return rows.some(
    (row) => row.id !== exceptId && normalizeClientName(row.name) === key,
  );
}

export type ClientInput = {
  name: string;
  phone: string | null;
  note: string;
  nextAction: string;
};

export type ObjectInput = {
  name: string;
  address: string | null;
  clientId: string | null;
  note: string;
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function nullableText(formData: FormData, name: string): string | null {
  const value = text(formData, name);

  return value.length === 0 ? null : value;
}

function tooLong(value: string, max: number): boolean {
  return value.length > max;
}

export function parseClientInput(formData: FormData): ParseResult<ClientInput> {
  const name = text(formData, "name");
  const phone = nullableText(formData, "phone");
  const note = text(formData, "note");
  const nextAction = text(formData, "nextAction");

  if (name.length === 0) {
    return { ok: false, error: "Укажите имя клиента." };
  }

  if (tooLong(name, CLIENT_NAME_MAX)) {
    return {
      ok: false,
      error: "Имя клиента не длиннее " + CLIENT_NAME_MAX + " символов.",
    };
  }

  if (phone !== null && !/\d/u.test(phone)) {
    return {
      ok: false,
      error: "Телефон должен содержать хотя бы одну цифру.",
    };
  }

  if (phone !== null && tooLong(phone, CLIENT_PHONE_MAX)) {
    return {
      ok: false,
      error: "Телефон не длиннее " + CLIENT_PHONE_MAX + " символов.",
    };
  }

  if (tooLong(note, CLIENT_NOTE_MAX)) {
    return {
      ok: false,
      error: "Заметка не длиннее " + CLIENT_NOTE_MAX + " символов.",
    };
  }

  if (tooLong(nextAction, CLIENT_NEXT_ACTION_MAX)) {
    return {
      ok: false,
      error:
        "Следующее действие не длиннее " +
        CLIENT_NEXT_ACTION_MAX +
        " символов.",
    };
  }

  return { ok: true, value: { name, phone, note, nextAction } };
}

export function parseObjectInput(formData: FormData): ParseResult<ObjectInput> {
  const name = text(formData, "name");
  const address = nullableText(formData, "address");
  const clientId = nullableText(formData, "clientId");
  const note = text(formData, "note");

  if (name.length === 0) {
    return { ok: false, error: "Укажите название объекта." };
  }

  if (tooLong(name, OBJECT_NAME_MAX)) {
    return {
      ok: false,
      error: "Название объекта не длиннее " + OBJECT_NAME_MAX + " символов.",
    };
  }

  if (address !== null && tooLong(address, OBJECT_ADDRESS_MAX)) {
    return {
      ok: false,
      error: "Адрес не длиннее " + OBJECT_ADDRESS_MAX + " символов.",
    };
  }

  if (tooLong(note, OBJECT_NOTE_MAX)) {
    return {
      ok: false,
      error: "Заметка не длиннее " + OBJECT_NOTE_MAX + " символов.",
    };
  }

  return { ok: true, value: { name, address, clientId, note } };
}
