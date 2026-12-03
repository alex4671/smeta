/** The data every editor intent returns to its fetcher. */

/** One version row the editor panel lists; labels are already formatted. */
export type EditorRevision = {
  id: string;
  number: number;
  /** Optional author note; empty when the version has only its number. */
  note: string;
  kind: "manual" | "send" | "approval" | "restore";
  authorName: string;
  createdAtLabel: string;
  totalLabel: string;
};

/** One approval-evidence row; labels are already formatted for the owner. */
export type EditorApproval = {
  id: string;
  kind: "approved" | "rejected" | "question";
  kindLabel: string;
  createdAtLabel: string;
  approvedAtLabel: string | null;
  revisionNumber: number;
  /** The budget variant frozen in the evidence. */
  variant: string;
  variantLabel: string;
  name: string;
  phone: string;
  email: string | null;
  comment: string;
  ipAddress: string | null;
  userAgent: string | null;
  consentVersion: string;
};

export type EditorActionData = {
  ok?: string;
  error?: string;
  /** A non-blocking notice, e.g. a duplicate client name that was not merged. */
  warning?: string;
  /** The server row moved on; the offline draft was deliberately not applied. */
  conflict?: boolean;
  /** The full share URL returned immediately after issuing or reissuing it. */
  shareUrl?: string;
  /** The result of a compare request; the versions panel renders it in place. */
  comparison?: import("./revisions").EstimateRevisionComparison;
  /** A second act for the same period; the owner has to confirm it. */
  actDuplicate?: { number: string; periodLabel: string };
};

/**
 * The optimistic numbers of one line as the editor sees them before the
 * autosave lands. A failed parse is null, and the editor keeps the last
 * accepted server value instead.
 */
export type ItemNumberDraft = {
  quantityMilli: number | null;
  unitPriceMinor: number | null;
  costPriceMinor: number | null;
  normQuantityMilli: number | null;
  wasteBasisPoints: number | null;
  clientVisible: boolean;
};
