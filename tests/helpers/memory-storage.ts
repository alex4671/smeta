/**
 * In-memory stand-in for the Object Storage client in unit tests. The app no
 * longer writes uploads to local disk, so tests assert bucket keys against
 * this map instead of the filesystem.
 */
const files = new Map<string, Uint8Array>();

export function memoryStorageReset(): void {
  files.clear();
}

export function memoryHasFile(key: string): boolean {
  return files.has(key);
}

export function memoryFileBytes(key: string): Uint8Array | null {
  return files.get(key) ?? null;
}

export async function memorySaveUploadBytes(
  key: string,
  bytes: Uint8Array,
): Promise<void> {
  files.set(key, Uint8Array.from(bytes));
}

export async function memoryReadUploadBytes(
  key: string,
): Promise<Buffer | null> {
  const bytes = files.get(key);

  return bytes ? Buffer.from(bytes) : null;
}

export async function memoryDeleteUploadBytes(key: string): Promise<void> {
  files.delete(key);
}
