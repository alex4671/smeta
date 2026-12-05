#!/usr/bin/env node
/**
 * Regenerate public/templates/kp-na-remont.xlsx.
 *
 * The commercial-offer template behind /shablony/kp-na-remont: parties, scope,
 * a priced work list, terms and an instruction sheet. Prices are deliberately
 * example-only; the page tells the reader to put their own numbers in.
 *
 *   npm run template:kp
 */
import { mkdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ExcelJS from "exceljs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "public/templates/kp-na-remont.xlsx");

const FIXED_DATE = new Date("2026-12-05T00:00:00.000Z");

const THIN = { style: "thin", color: { argb: "FFCBD5E1" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const MONEY = "#,##0.00";

function border(row, columns) {
  for (let column = 1; column <= columns; column += 1) {
    row.getCell(column).border = BORDER;
  }
}

function field(sheet, row, label, value, valueRange) {
  sheet.getCell("A" + row).value = label;
  sheet.getCell("A" + row).font = { bold: true, size: 10 };
  sheet.mergeCells(valueRange);
  const cell = sheet.getCell(valueRange.split(":")[0]);
  cell.value = value;
  cell.alignment = { wrapText: true, vertical: "middle" };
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
  item.getCell(4).numFmt = "#,##0.00";
  item.getCell(5).numFmt = MONEY;
  item.getCell(6).numFmt = MONEY;
  item.getCell(2).alignment = { wrapText: true, vertical: "middle" };
  item.height = 22;
  border(item, 6);
}

function buildOfferSheet(workbook) {
  const sheet = workbook.addWorksheet("КП", {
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
  title.value = "КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ НА РЕМОНТ";
  title.font = { bold: true, size: 16 };
  title.alignment = { horizontal: "center", vertical: "middle" };
  sheet.getRow(1).height = 30;

  field(sheet, 3, "Исполнитель", "Бригада «Пример», ИП Иванов И. И.", "B3:D3");
  field(sheet, 4, "Заказчик", "Петров П. П.", "B4:D4");
  field(sheet, 5, "Объект", "Квартира, санузел", "B5:D5");

  sheet.getCell("E3").value = "№ КП";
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

  for (const row of [3, 4, 5]) border(sheet.getRow(row), 6);

  const section = sheet.getRow(7);
  section.getCell(1).value = "Что входит в работы";
  sheet.mergeCells("A7:F7");
  section.getCell(1).font = { bold: true, size: 12 };
  section.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE2E8F0" },
  };
  section.height = 24;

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

  addItem(sheet, 9, "1", "Демонтаж плитки", "м²", 12, 350);
  addItem(sheet, 10, "2", "Штукатурка стен", "м²", 45, 650);
  addItem(sheet, 11, "3", "Укладка плитки", "м²", 12, 1400);
  addItem(sheet, 12, "4", "Затирка швов", "м²", 12, 250);
  addItem(sheet, 13, "5", "Установка сантехники", "компл.", 1, 4500);

  const totalRow = 14;
  sheet.mergeCells("A" + totalRow + ":E" + totalRow);
  sheet.getCell("A" + totalRow).value = "Итого по работам";
  sheet.getCell("A" + totalRow).font = { bold: true, size: 12 };
  sheet.getCell("A" + totalRow).alignment = { horizontal: "right" };
  sheet.getCell("F" + totalRow).value = { formula: "SUM(F9:F13)" };
  sheet.getCell("F" + totalRow).numFmt = MONEY;
  sheet.getCell("F" + totalRow).font = { bold: true, size: 12 };
  sheet.getCell("F" + totalRow).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFEF3C7" },
  };
  border(sheet.getRow(totalRow), 6);

  const termsTitle = sheet.getRow(16);
  termsTitle.getCell(1).value = "Срок и условия";
  sheet.mergeCells("A16:F16");
  termsTitle.getCell(1).font = { bold: true, size: 12 };
  termsTitle.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE2E8F0" },
  };
  termsTitle.height = 24;

  const terms = [
    ["Срок выполнения", "20 рабочих дней с даты аванса"],
    ["Аванс", "30% — на материалы и первый этап"],
    ["Порядок оплаты", "Аванс, затем этапы; остаток — после акта и приёмки"],
    ["Материалы", "Указать: кто покупает и как подтверждаются"],
    [
      "Что не входит",
      "Вывоз крупного мусора, подъём на этаж без лифта, работы по проекту",
    ],
  ];

  let row = 17;

  for (const [label, value] of terms) {
    sheet.getCell("A" + row).value = label;
    sheet.getCell("A" + row).font = { bold: true, size: 10 };
    sheet.mergeCells("A" + row + ":B" + row);
    sheet.mergeCells("C" + row + ":F" + row);
    const cell = sheet.getCell("C" + row);
    cell.value = value;
    cell.alignment = { wrapText: true, vertical: "middle" };
    sheet.getRow(row).height = 30;
    border(sheet.getRow(row), 6);
    row += 1;
  }

  row += 1;
  sheet.mergeCells("A" + row + ":F" + row);
  sheet.getCell("A" + row).value =
    "Это пример структуры и цен, а не прайс. Подставьте свои работы, объёмы и цены.";
  sheet.getCell("A" + row).font = { italic: true, size: 9 };
  sheet.getCell("A" + row).alignment = { wrapText: true };
  row += 1;

  sheet.mergeCells("A" + row + ":F" + row);
  sheet.getCell("A" + row).value =
    "Перед отправкой проверьте срок действия цены, аванс и то, что не входит в работы.";
  sheet.getCell("A" + row).font = { italic: true, size: 9 };
  sheet.getCell("A" + row).alignment = { wrapText: true };

  sheet.pageSetup.printArea = "A1:F" + row;

  return sheet;
}

function buildInstructionSheet(workbook) {
  const sheet = workbook.addWorksheet("Инструкция");

  sheet.columns = [{ width: 5 }, { width: 100 }];

  sheet.mergeCells("A1:B1");
  sheet.getCell("A1").value = "Как заполнить КП и отправить заказчику";
  sheet.getCell("A1").font = { bold: true, size: 14 };
  sheet.getCell("A1").alignment = { vertical: "middle" };
  sheet.getRow(1).height = 28;

  const steps = [
    [
      "1",
      "Заполните шапку: исполнитель, заказчик, объект, номер КП, дата и срок действия цены. Если работаете как ИП или самозанятый, добавьте ИНН и статус.",
    ],
    [
      "2",
      "Перечислите работы: наименование, единица, количество и цена за единицу. Не пишите «работы по проекту» без объёма — заказчик не поймёт, за что платит.",
    ],
    [
      "3",
      "Проверьте итог: он считается формулой. Если добавляете строки, растяните формулу суммы вниз.",
    ],
    [
      "4",
      "Заполните срок и условия: когда начинаете, какой аванс, как идут этапы, что не входит в цену.",
    ],
    [
      "5",
      "Сохраните файл в PDF или отправьте ссылку на смету в редакторе. Перед отправкой проверьте телефон: заказчик часто открывает документ с мобильного.",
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
  sheet.getCell("A" + row).value = "Частые ошибки";
  sheet.getCell("A" + row).font = { bold: true, size: 12 };
  row += 1;

  const mistakes = [
    "Нет срока действия цены — через месяц материалы подорожали, а обещание осталось.",
    "Материалы спрятаны в цене работы — спорят, входит ли плитка в укладку.",
    "Одна сумма без разбивки — заказчик не может сравнить с другим предложением.",
    "Не указан аванс — заказчик думает, что платить до сдачи не нужно.",
    "Нет контактов — документ выглядит как черновик из мессенджера.",
  ];

  for (const mistake of mistakes) {
    const line = sheet.getRow(row);
    line.getCell(1).value = "•";
    line.getCell(1).alignment = { horizontal: "center" };
    line.getCell(2).value = mistake;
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
workbook.calcProperties.fullCalcOnLoad = true;

buildOfferSheet(workbook);
buildInstructionSheet(workbook);

await mkdir(dirname(target), { recursive: true });
await workbook.xlsx.writeFile(target);

const info = await stat(target);

console.log(
  "Wrote public/templates/kp-na-remont.xlsx (" + info.size + " bytes)",
);
