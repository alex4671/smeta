import { deflateSync } from "node:zlib";

import createQrCode from "qrcode-generator";

/**
 * Server-side QR rendering for the public link.
 *
 * qrcode-generator builds the module matrix; this module encodes that matrix
 * as a small PNG data URL because @react-pdf/renderer embeds PNG/JPEG, not
 * SVG or the library's GIF helper. The image is generated on the server and
 * travels inside the PDF bytes, so every device sees the same QR.
 */

const SCALE = 4;
const MARGIN = 4; // quiet zone in modules, the QR specification's minimum.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let index = 0; index < 256; index += 1) {
    let value = index;

    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }

    table[index] = value >>> 0;
  }

  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.byteLength, 0);
  header.write(type, 4, "ascii");

  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([header.subarray(4), data])), 0);

  return Buffer.concat([header, data, crc]);
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function matrixToPng(
  modules: number,
  isDark: (row: number, col: number) => boolean,
): Buffer {
  const cells = modules + MARGIN * 2;
  const size = cells * SCALE;
  const rows = Buffer.alloc((size + 1) * size);

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size + 1);
    rows[rowStart] = 0; // PNG filter type: none
    const moduleRow = Math.floor(y / SCALE) - MARGIN;

    for (let x = 0; x < size; x += 1) {
      const moduleCol = Math.floor(x / SCALE) - MARGIN;
      const dark =
        moduleRow >= 0 &&
        moduleRow < modules &&
        moduleCol >= 0 &&
        moduleCol < modules &&
        isDark(moduleRow, moduleCol);

      rows[rowStart + 1 + x] = dark ? 0 : 255;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlace

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** A data URL ready for <Image src> in the PDF renderer. */
export function qrPngDataUrl(text: string): string {
  const code = createQrCode(0, "M");

  code.addData(text, "Byte");
  code.make();

  const modules = code.getModuleCount();
  const png = matrixToPng(modules, (row, col) => code.isDark(row, col));

  return "data:image/png;base64," + png.toString("base64");
}
