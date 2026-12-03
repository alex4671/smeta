import { describe, expect, it } from "vitest";

import { qrPngDataUrl } from "../../app/lib/estimates/share-qr.server";

const URL =
  "https://smeta.example/s/v2.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBB";

function bytesOf(dataUrl: string): Buffer {
  expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);

  return Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
}

describe("server QR image", () => {
  it("renders a square PNG data URL", () => {
    const bytes = bytesOf(qrPngDataUrl(URL));

    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    const ihdr = bytes.indexOf(Buffer.from("IHDR"));
    const width = bytes.readUInt32BE(ihdr + 4);
    const height = bytes.readUInt32BE(ihdr + 8);

    expect(width).toBeGreaterThan(60);
    expect(width).toBe(height);
  });

  it("renders different data for different links", () => {
    const first = bytesOf(qrPngDataUrl(URL));
    const second = bytesOf(qrPngDataUrl(URL.replace("BBBB", "CCCC")));

    expect(first.equals(second)).toBe(false);
  });
});
