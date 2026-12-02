import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { readXlsxSheet } from "../../app/lib/price-list/import-xlsx.server";

async function workbookBytes(
  rows: readonly (readonly (string | number | null)[])[],
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Прайс");

  for (const row of rows) sheet.addRow([...row]);

  const buffer = await workbook.xlsx.writeBuffer();

  return new Uint8Array(buffer as ArrayBuffer);
}

describe("xlsx reading", () => {
  it("reads headers and keeps numbers readable", async () => {
    const bytes = await workbookBytes([
      ["Наименование", "Ед. изм.", "Цена", null, "Категория"],
      ["Укладка плитки", "м²", 1200.5, null, "Плитка"],
      ["Плинтус", "шт.", 50, null, null],
    ]);

    expect(await readXlsxSheet(bytes)).toEqual({
      headers: ["Наименование", "Ед. изм.", "Цена", "", "Категория"],
      rows: [
        ["Укладка плитки", "м²", "1200.5", "", "Плитка"],
        ["Плинтус", "шт.", "50", "", ""],
      ],
    });
  });

  it("reads the first worksheet and ignores the rest", async () => {
    const workbook = new ExcelJS.Workbook();
    const first = workbook.addWorksheet("Первая");
    const second = workbook.addWorksheet("Вторая");

    first.addRow(["Название", "Единица"]);
    first.addRow(["Работа", "шт."]);
    second.addRow(["Чужая", "м²"]);

    const bytes = new Uint8Array(
      (await workbook.xlsx.writeBuffer()) as ArrayBuffer,
    );

    expect(await readXlsxSheet(bytes)).toEqual({
      headers: ["Название", "Единица"],
      rows: [["Работа", "шт."]],
    });
  });

  it("fails on a file that has no worksheets", async () => {
    const workbook = new ExcelJS.Workbook();
    const bytes = new Uint8Array(
      (await workbook.xlsx.writeBuffer()) as ArrayBuffer,
    );

    await expect(readXlsxSheet(bytes)).rejects.toThrow(/лист/);
  });
});
