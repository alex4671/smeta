import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  memoryFileBytes,
  memoryHasFile,
  memoryStorageReset,
} from "../helpers/memory-storage";

vi.mock("../../app/lib/photos/storage.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/photos/storage.server")
    >();
  const memory = await import("../helpers/memory-storage");

  return {
    ...actual,
    saveUploadBytes: memory.memorySaveUploadBytes,
    readUploadBytes: memory.memoryReadUploadBytes,
    deleteUploadBytes: memory.memoryDeleteUploadBytes,
    savePhotoBytes: memory.memorySaveUploadBytes,
    readPhotoBytes: memory.memoryReadUploadBytes,
    deletePhotoBytes: memory.memoryDeleteUploadBytes,
  };
});

import {
  deleteStoredUserAvatar,
  isUserAvatarKey,
  readUserAvatar,
  saveUserAvatar,
} from "../../app/lib/profile/avatar.server";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

beforeEach(() => {
  memoryStorageReset();
});

describe("user avatar storage", () => {
  it("stores and reads an avatar under the owner's avatar folder", async () => {
    const key = await saveUserAvatar("user-a", "image/png", PNG);

    expect(key).toMatch(/^users\/user-a\/avatar\/[0-9a-f-]{36}\.png$/);
    expect(memoryHasFile(key)).toBe(true);
    expect(memoryFileBytes(key)).toEqual(PNG);

    const read = await readUserAvatar("user-a", key);

    expect(read?.mimeType).toBe("image/png");
    expect([...(read?.bytes ?? [])]).toEqual([...PNG]);
    expect(await readUserAvatar("user-b", key)).toBeNull();
    expect(isUserAvatarKey("user-a", key)).toBe(true);
    expect(isUserAvatarKey("user-b", key)).toBe(false);
  });

  it("deletes only stored avatar keys", async () => {
    const key = await saveUserAvatar("user-a", "image/jpeg", PNG);

    await deleteStoredUserAvatar("user-a", "https://example.com/avatar.png");
    expect(memoryHasFile(key)).toBe(true);

    await deleteStoredUserAvatar("user-a", key);
    expect(memoryHasFile(key)).toBe(false);
  });
});
