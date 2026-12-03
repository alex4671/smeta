/**
 * The four photo-report kinds. The value is stored in SQLite and the label is
 * the only Russian copy, so the editor and the public page cannot drift apart.
 */
export const PHOTO_KINDS = ["before", "after", "hidden_work", "other"] as const;

export type PhotoKind = (typeof PHOTO_KINDS)[number];

/** The reading order of a photo report: before, after, hidden work, other. */
export const PHOTO_KIND_ORDER: readonly PhotoKind[] = [
  "before",
  "after",
  "hidden_work",
  "other",
];

const LABELS: Record<PhotoKind, string> = {
  before: "До",
  after: "После",
  hidden_work: "Скрытые работы",
  other: "Другое",
};

/** Unknown legacy values read as `other`; a new upload is strict. */
export function normalizePhotoKind(value: unknown): PhotoKind {
  return typeof value === "string" &&
    (PHOTO_KINDS as readonly string[]).includes(value)
    ? (value as PhotoKind)
    : "other";
}

/** Strict input for an upload: an unknown kind is a bad request. */
export function readPhotoKind(value: unknown): PhotoKind | null {
  return typeof value === "string" &&
    (PHOTO_KINDS as readonly string[]).includes(value)
    ? (value as PhotoKind)
    : null;
}

export function photoKindLabel(kind: PhotoKind): string {
  return LABELS[kind];
}
