/** The data every editor intent returns to its fetcher. */
export type EditorActionData = {
  ok?: string;
  error?: string;
  /**
   * The one-time full share URL. Only its token hash is stored, so this is the
   * only moment the address can be copied.
   */
  shareUrl?: string;
};
