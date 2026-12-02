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
