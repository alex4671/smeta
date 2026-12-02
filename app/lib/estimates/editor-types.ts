/** The data every editor intent returns to its fetcher. */
export type EditorActionData = {
  ok?: string;
  error?: string;
  /** The server row moved on; the offline draft was deliberately not applied. */
  conflict?: boolean;
  /**
   * The one-time full share URL. Only its token hash is stored, so this is the
   * only moment the address can be copied.
   */
  shareUrl?: string;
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
