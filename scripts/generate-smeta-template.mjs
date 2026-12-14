#!/usr/bin/env node
/**
 * Regenerate public/templates/smeta-v-excel.xlsx.
 *
 * The workbook is the free lead magnet behind /shablony/smeta-v-excel: a
 * working estimate with three sections, formulas, a discount/markup block and
 * a five-step instruction sheet. Prices in it are deliberately example-only.
 *
 *   bun run template:excel
 */
import { mkdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ExcelJS from "exceljs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "public/templates/smeta-v-excel.xlsx");

const FIXED_DATE = new Date("2026-12-05T00:00:00.000Z");

const THIN = { style: "thin", color: { argb: "FFCBD5E1" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

const MONEY = "#,##0.00";
const QUANTITY = "#,##0.00";
const PERCENT = '0.00"%"';

function border(row) {
  for (let column = 1; column <= 6; column += 1) {
    row.getCell(column).border = BORDER;
  }
}

function addSection(sheet, row, title) {
  const section = sheet.getRow(row);

  section.getCell(1).value = title;
  sheet.mergeCells("A" + row + ":F" + row);
  section.getCell(1).font = { bold: true, size: 12 };
  section.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE2E8F0" },
  };
  section.getCell(1).alignment = { vertical: "middle" };
  section.height = 24;
  border(section);
}

function addItem(sheet, row, number, name, unit, quantity, price) {
  const item = sheet.getRow(row);

  item.getCell(1).value = number;
  item.getCell(2).value = name;
  item.getCell(3).value = unit;
  item.getCell(4).value = quantity;
  item.getCell(5).value = price;
  item.getCell(6).value = { formula: "D" + row + "*E" + row };

  item.getCell(1).alignment = { horizontal: "center" };
  item.getCell(3).alignment = { horizontal: "center" };
  item.getCell(4).numFmt = QUANTITY;
  item.getCell(5).numFmt = MONEY;
  item.getCell(6).numFmt = MONEY;
  item.getCell(2).alignment = { wrapText: true, vertical: "middle" };
  item.height = 22;
  border(item);
}

function addSubtotal(sheet, row, first, last) {
  const subtotal = sheet.getRow(row);

  sheet.mergeCells("A" + row + ":D" + row);
  subtotal.getCell(1).value = "Итого по разделу";
  subtotal.getCell(1).alignment = { horizontal: "right" };
  subtotal.getCell(1).font = { bold: true };
  subtotal.getCell(5).value = "";
  subtotal.getCell(6).value = {
    formula: "SUM(F" + first + ":F" + last + ")",
  };
  subtotal.getCell(6).numFmt = MONEY;
  subtotal.getCell(6).font = { bold: true };
  border(subtotal);
}

function buildEstimateSheet(workbook) {
  const sheet = workbook.addWorksheet("Смета", {
    views: [{ state: "frozen", ySplit: 8 }],
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: {
        left: 0.4,
        right: 0.4,
        top: 0.5,
        bottom: 0.5,
        header: 0.2,
        footer: 0.2,
      },
    },
  });

  sheet.columns = [
    { key: "number", width: 7 },
    { key: "name", width: 46 },
    { key: "unit", width: 8 },
    { key: "quantity", width: 11 },
    { key: "price", width: 13 },
    { key: "total", width: 15 },
  ];

  sheet.mergeCells("A1:F1");
  const title = sheet.getCell("A1");
  title.value = "СМЕТА НА РЕМОНТ";
  title.font = { bold: true, size: 16 };
  title.alignment = { horizontal: "center", vertical: "middle" };
  sheet.getRow(1).height = 30;

  const field = (row, label, value, valueRange) => {
    sheet.getCell("A" + row).value = label;
    sheet.getCell("A" + row).font = { bold: true, size: 10 };
    sheet.mergeCells(valueRange);
    const cell = sheet.getCell(valueRange.split(":")[0]);
    cell.value = value;
    cell.alignment = { wrapText: true, vertical: "middle" };
  };

  field(3, "Исполнитель", "Бригада «Пример», ИП Иванов И. И.", "B3:D3");
  field(3 + 1, "Заказчик", "Петров П. П.", "B4:D4");
  field(5, "Объект", "Квартира, санузел", "B5:D5");

  sheet.getCell("E3").value = "№ сметы";
  sheet.getCell("E3").font = { bold: true, size: 10 };
  sheet.getCell("F3").value = 1;
  sheet.getCell("F3").alignment = { horizontal: "center" };

  sheet.getCell("E4").value = "Дата";
  sheet.getCell("E4").font = { bold: true, size: 10 };
  sheet.getCell("F4").value = "05.12.2026";
  sheet.getCell("F4").alignment = { horizontal: "center" };

  sheet.getCell("E5").value = "Срок действия";
  sheet.getCell("E5").font = { bold: true, size: 10 };
  sheet.getCell("F5").value = "12.12.2026";
  sheet.getCell("F5").alignment = { horizontal: "center" };

  for (const row of [3, 4, 5]) {
    border(sheet.getRow(row));
  }

  const header = sheet.getRow(8);

  header.values = ["№", "Работа", "Ед.", "Кол-во", "Цена, ₽", "Сумма, ₽"];
  header.height = 26;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E293B" },
    };
    cell.border = BORDER;
  });

  addSection(sheet, 9, "1. Демонтаж и подготовка");
  addItem(sheet, 10, "1.1", "Демонтаж плитки", "м²", 12, 350);
  addItem(sheet, 11, "1.2", "Демонтаж сантехники", "компл.", 1, 2500);
  addItem(sheet, 12, "1.3", "Вывоз мусора", "меш.", 8, 450);
  addSubtotal(sheet, 13, 10, 12);

  addSection(sheet, 14, "2. Черновые работы");
  addItem(sheet, 15, "2.1", "Штукатурка стен", "м²", 45, 650);
  addItem(sheet, 16, "2.2", "Стяжка пола", "м²", 6, 900);
  addItem(sheet, 17, "2.3", "Разводка сантехники", "точка", 3, 3500);
  addSubtotal(sheet, 18, 15, 17);

  addSection(sheet, 19, "3. Чистовые работы");
  addItem(sheet, 20, "3.1", "Укладка плитки", "м²", 12, 1400);
  addItem(sheet, 21, "3.2", "Затирка швов", "м²", 12, 250);
  addItem(sheet, 22, "3.3", "Установка сантехники", "компл.", 1, 4500);
  addSubtotal(sheet, 23, 20, 22);

  const totalRow = 25;
  sheet.mergeCells("A" + totalRow + ":D" + totalRow);
  sheet.getCell("A" + totalRow).value = "Итого по разделам";
  sheet.getCell("A" + totalRow).font = { bold: true, size: 12 };
  sheet.getCell("A" + totalRow).alignment = { horizontal: "right" };
  sheet.getCell("F" + totalRow).value = {
    formula: "SUM(F13,F18,F23)",
  };
  sheet.getCell("F" + totalRow).numFmt = MONEY;
  sheet.getCell("F" + totalRow).font = { bold: true, size: 12 };
  border(sheet.getRow(totalRow));

  const discountPercent = 26;
  sheet.mergeCells("A" + discountPercent + ":D" + discountPercent);
  sheet.getCell("A" + discountPercent).value = "Скидка, %";
  sheet.getCell("A" + discountPercent).alignment = { horizontal: "right" };
  sheet.getCell("F" + discountPercent).value = 0;
  sheet.getCell("F" + discountPercent).numFmt = PERCENT;
  border(sheet.getRow(discountPercent));

  const discountAmount = 27;
  sheet.mergeCells("A" + discountAmount + ":D" + discountAmount);
  sheet.getCell("A" + discountAmount).value = "Скидка, ₽";
  sheet.getCell("A" + discountAmount).alignment = { horizontal: "right" };
  sheet.getCell("F" + discountAmount).value = {
    formula: "ROUND(F25*F26/100,2)",
  };
  sheet.getCell("F" + discountAmount).numFmt = MONEY;
  border(sheet.getRow(discountAmount));

  const markupPercent = 28;
  sheet.mergeCells("A" + markupPercent + ":D" + markupPercent);
  sheet.getCell("A" + markupPercent).value = "Наценка, %";
  sheet.getCell("A" + markupPercent).alignment = { horizontal: "right" };
  sheet.getCell("F" + markupPercent).value = 0;
  sheet.getCell("F" + markupPercent).numFmt = PERCENT;
  border(sheet.getRow(markupPercent));

  const markupAmount = 29;
  sheet.mergeCells("A" + markupAmount + ":D" + markupAmount);
  sheet.getCell("A" + markupAmount).value = "Наценка, ₽";
  sheet.getCell("A" + markupAmount).alignment = { horizontal: "right" };
  sheet.getCell("F" + markupAmount).value = {
    formula: "ROUND(F25*F28/100,2)",
  };
  sheet.getCell("F" + markupAmount).numFmt = MONEY;
  border(sheet.getRow(markupAmount));

  const payable = 30;
  sheet.mergeCells("A" + payable + ":E" + payable);
  sheet.getCell("A" + payable).value = "К оплате";
  sheet.getCell("A" + payable).font = { bold: true, size: 13 };
  sheet.getCell("A" + payable).alignment = { horizontal: "right" };
  sheet.getCell("F" + payable).value = {
    formula: "F25-F27+F29",
  };
  sheet.getCell("F" + payable).numFmt = MONEY;
  sheet.getCell("F" + payable).font = { bold: true, size: 13 };
  sheet.getCell("F" + payable).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFEF3C7" },
  };
  border(sheet.getRow(payable));

  sheet.mergeCells("A32:F32");
  sheet.getCell("A32").value =
    "Это пример структуры и формул, а не прайс. Подставьте свои работы, объёмы и цены.";
  sheet.getCell("A32").font = { italic: true, size: 9 };
  sheet.getCell("A32").alignment = { wrapText: true };

  sheet.mergeCells("A33:F33");
  sheet.getCell("A33").value =
    "Скидка и наценка считаются от итоговой суммы работ. Проверьте округление перед отправкой заказчику.";
  sheet.getCell("A33").font = { italic: true, size: 9 };
  sheet.getCell("A33").alignment = { wrapText: true };

  sheet.pageSetup.printArea = "A1:F33";

  return sheet;
}

function buildInstructionSheet(workbook) {
  const sheet = workbook.addWorksheet("Инструкция");

  sheet.columns = [{ width: 5 }, { width: 100 }];

  sheet.mergeCells("A1:B1");
  sheet.getCell("A1").value = "Как заполнить смету и отправить заказчику";
  sheet.getCell("A1").font = { bold: true, size: 14 };
  sheet.getCell("A1").alignment = { vertical: "middle" };
  sheet.getRow(1).height = 28;

  const steps = [
    [
      "1",
      "Заполните шапку: исполнитель, заказчик, объект, номер сметы и дата. Если работаете как ИП, добавьте ИНН и реквизиты в поле исполнителя.",
    ],
    [
      "2",
      "Переименуйте разделы под свой порядок работ. В примере их три: демонтаж, черновые и чистовые работы. Можно добавить четвёртый раздел — скопируйте строку заголовка и поправьте формулу итога.",
    ],
    [
      "3",
      "Впишите работу, единицу и количество. Цену указывайте за единицу: за м², за точку, за комплект. Сумма в последней колонке посчитается сама.",
    ],
    [
      "4",
      "Поставьте скидку или наценку в процентах в блоке под итогом. Если ни то, ни другое не нужно, оставьте 0 — сумма к оплате не изменится.",
    ],
    [
      "5",
      "Проверьте итог, сохраните файл в PDF или отправьте ссылку заказчику. Перед отправкой убедитесь, что срок действия цены и условия оплаты заполнены.",
    ],
  ];

  let row = 3;

  for (const [number, text] of steps) {
    const step = sheet.getRow(row);

    step.getCell(1).value = number;
    step.getCell(1).font = { bold: true, size: 12 };
    step.getCell(1).alignment = { horizontal: "center", vertical: "top" };
    step.getCell(2).value = text;
    step.getCell(2).alignment = { wrapText: true, vertical: "top" };
    step.height = 54;
    row += 1;
  }

  row += 1;
  sheet.mergeCells("A" + row + ":B" + row);
  sheet.getCell("A" + row).value = "Что проверить перед отправкой";
  sheet.getCell("A" + row).font = { bold: true, size: 12 };
  row += 1;

  const checks = [
    "У каждой строки есть работа, единица и количество.",
    "Цена указана за единицу, а не за весь объём.",
    "Итог по разделам сходится с суммой к оплате.",
    "Срок действия сметы и условия аванса заполнены.",
    "Файл открывается на телефоне, а PDF читается без Excel.",
  ];

  for (const check of checks) {
    const line = sheet.getRow(row);
    line.getCell(1).value = "•";
    line.getCell(1).alignment = { horizontal: "center" };
    line.getCell(2).value = check;
    line.getCell(2).alignment = { wrapText: true };
    row += 1;
  }

  row += 1;
  sheet.mergeCells("A" + row + ":B" + row);
  sheet.getCell("A" + row).value =
    "Хотите ссылку, согласование и акт вместо файла? Соберите смету в редакторе: первые три сметы бесплатно.";
  sheet.getCell("A" + row).font = { italic: true, size: 10 };
  sheet.getCell("A" + row).alignment = { wrapText: true };

  return sheet;
}

const workbook = new ExcelJS.Workbook();

workbook.creator = "Смета";
workbook.lastModifiedBy = "Смета";
workbook.created = FIXED_DATE;
workbook.modified = FIXED_DATE;
// Excel recalculates on open; LibreOffice and previewers then show the totals
// instead of the zero they would otherwise cache for a freshly written formula.
workbook.calcProperties.fullCalcOnLoad = true;

buildEstimateSheet(workbook);
buildInstructionSheet(workbook);

await mkdir(dirname(target), { recursive: true });
await workbook.xlsx.writeFile(target);

const info = await stat(target);

console.log(
  "Wrote public/templates/smeta-v-excel.xlsx (" + info.size + " bytes)",
);
