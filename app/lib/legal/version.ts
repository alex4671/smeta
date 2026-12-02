/**
 * One version for every legal document a visitor can accept. Bumping it is a
 * deliberate product decision: consent rows keep the version they were accepted
 * under, so old evidence is never rewritten by a later edit.
 */
export const LEGAL_DOCUMENT_VERSION = "2026-12-02";

/** An operator may override the version without a deploy; an empty value never does. */
export function legalVersionFromEnv(value: string | null | undefined): string {
  const trimmed = value?.trim();

  return trimmed ? trimmed : LEGAL_DOCUMENT_VERSION;
}
