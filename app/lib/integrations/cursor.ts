/**
 * Opaque keyset cursors for the public API.
 *
 * A cursor carries the sort key and the row id of the last item on the page,
 * base64url-encoded. The client treats it as opaque; the server decodes it,
 * rejects anything malformed as 400 and never lets it select a different
 * owner because ownership stays in the query. Keyset paging does not skip or
 * repeat a row when new estimates arrive between two requests, which offset
 * paging would.
 */

export type ListCursor = {
  /** Epoch milliseconds of the row's sort timestamp. */
  at: number;
  id: string;
};

export function encodeCursor(cursor: ListCursor): string {
  return Buffer.from(JSON.stringify([cursor.at, cursor.id]), "utf8").toString(
    "base64url",
  );
}

export function decodeCursor(raw: string): ListCursor | null {
  if (raw.length === 0 || raw.length > 512) return null;

  try {
    const value = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as unknown;

    if (!Array.isArray(value) || value.length !== 2) return null;

    const [at, id] = value;

    if (
      typeof at !== "number" ||
      !Number.isSafeInteger(at) ||
      at < 0 ||
      typeof id !== "string" ||
      id.length === 0 ||
      id.length > 200
    ) {
      return null;
    }

    return { at, id };
  } catch {
    return null;
  }
}
