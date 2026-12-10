import { parseDemoDraft, serializeDemoDraft, type DemoDraft } from "./draft";

/**
 * The one-time demo handoff. It lives in this browser, not in the database:
 * saving before login must create no rows, and a visitor who signs up in the
 * same browser can turn the payload into a real estimate in one click.
 */
export const DEMO_DRAFT_STORAGE_KEY = "smeta:demo-draft:v1";

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedDraft: DemoDraft | null = null;

function readRaw(): string | null {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage.getItem(DEMO_DRAFT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function snapshot(): DemoDraft | null {
  const raw = readRaw();

  if (raw !== cachedRaw) {
    cachedRaw = raw;

    if (raw) {
      const parsed = parseDemoDraft(raw);
      cachedDraft = parsed.ok ? parsed.draft : null;
    } else {
      cachedDraft = null;
    }
  }

  return cachedDraft;
}

function notify(): void {
  cachedRaw = undefined;

  for (const listener of listeners) listener();
}

/**
 * A tiny external store over local storage, so the resume card reads it
 * through `useSyncExternalStore` instead of setting state from an effect.
 */
export function subscribeDemoDraft(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** The last edit this browser holds, or null for a fresh visitor. */
export function readDemoDraft(): DemoDraft | null {
  return snapshot();
}

export function getDemoDraftSnapshot(): DemoDraft | null {
  return snapshot();
}

export function getDemoDraftServerSnapshot(): DemoDraft | null {
  return null;
}

export function writeDemoDraft(draft: DemoDraft): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      DEMO_DRAFT_STORAGE_KEY,
      serializeDemoDraft(draft),
    );
    notify();
  } catch {
    // A browser that forbids storage still gets the signup link; only the
    // convenience handoff is lost.
  }
}

export function clearDemoDraft(): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.removeItem(DEMO_DRAFT_STORAGE_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }

  notify();
}
