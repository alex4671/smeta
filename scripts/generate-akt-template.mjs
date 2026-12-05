#!/usr/bin/env node
/**
 * Regenerate public/templates/akt-vypolnennyh-rabot.xlsx.
 *
 * The completion-act template behind /shablony/akt-vypolnennyh-rabot: plan vs
 * actual quantities, prices, the act total, the advance received and the
 * balance due. Prices are example-only.
 *
 *   npm run template:akt
 */
import { mkdir, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ExcelJS from "exceljs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(root, "public/templates/akt-vypolnennyh-rabot.xlsx");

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

function addItem(sheet, row, number, name, unit, planned, completed, price) {
  const item = sheet.getRow(row);

  item.getCell(1).value = number;
  item.getCell(2).value = name;
  item.getCell(3).value = unit;
  item.getCell(4).value = planned;
  item.getCell(5).value = completed;
  item.getCell(6).value = price;
  item.getCell(7).value = { formula: "E" + row + "*F" + row };
  item.getCell(1).alignment = { horizontal: "center" };
  item.getCell(3).alignment = { horizontal: "center" };
  item.getCell(4).numFmt = "#,##0.00";
  item.getCell(5).numFmt = "#,##0.00";
  item.getCell(6).numFmt = MONEY;
  item.getCell(7).numFmt = MONEY;
  item.getCell(2).alignment = { wrapText: true, vertical: "middle" };
  item.height = 22;
  border(item, 7);
}

function buildActSheet(workbook) {
  const sheet = workbook.addWorksheet("Акт", {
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
    { key: "number", width: 6 },
    { key: "name", width: 42 },
    { key: "unit", width: 8 },
    { key: "planned", width: 11 },
    { key: "completed", width: 11 },
    { key: "price", width: 13 },
    { key: "total", width: 15 },
  ];

  sheet.mergeCells("A1:G1");
  const title = sheet.getCell("A1");
  title.value = "АКТ ВЫПОЛНЕННЫХ РАБОТ";
  title.font = { bold: true, size: 16 };
  title.alignment = { horizontal: "center", vertical: "middle" };
  sheet.getRow(1).height = 30;

  field(sheet, 3, "Исполнитель", "Бригада «Пример», ИП Иванов И. И.", "B3:D3");
  field(sheet, 4, "Заказчик", "Петров П. П.", "B4:D4");
  field(sheet, 5, "Объект", "Квартира, санузел", "B5:D5");

  sheet.getCell("E3").value = "№ акта";
  sheet.getCell("E3").font = { bold: true, size: 10 };
  sheet.mergeCells("F3:G3");
  sheet.getCell("F3").value = 1;
  sheet.getCell("F3").alignment = { horizontal: "center" };

  sheet.getCell("E4").value = "Дата";
  sheet.getCell("E4").font = { bold: true, size: 10 };
  sheet.mergeCells("F4:G4");
  sheet.getCell("F4").value = "05.12.2026";
  sheet.getCell("F4").alignment = { horizontal: "center" };

  sheet.getCell("E5").value = "Основание";
  sheet.getCell("E5").font = { bold: true, size: 10 };
  sheet.mergeCells("F5:G5");
  sheet.getCell("F5").value = "Смета № 1 от 05.12.2026";
  sheet.getCell("F5").alignment = { horizontal: "center", wrapText: true };

  for (const row of [3, 4, 5]) border(sheet.getRow(row), 7);

  const section = sheet.getRow(7);
  section.getCell(1).value = "Выполненные работы";
  sheet.mergeCells("A7:G7");
  section.getCell(1).font = { bold: true, size: 12 };
  section.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE2E8F0" },
  };
  section.height = 24;

  const header = sheet.getRow(8);
  header.values = [
    "№",
    "Работа",
    "Ед.",
    "По смете",
    "Выполнено",
    "Цена, ₽",
    "Сумма, ₽",
  ];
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

  addItem(sheet, 9, "1", "Демонтаж плитки", "м²", 12, 12, 350);
  addItem(sheet, 10, "2", "Штукатурка стен", "м²", 45, 45, 650);
  addItem(sheet, 11, "3", "Укладка плитки", "м²", 12, 12, 1400);

  const totalRow = 12;
  sheet.mergeCells("A" + totalRow + ":F" + totalRow);
  sheet.getCell("A" + totalRow).value = "Итого по акту";
  sheet.getCell("A" + totalRow).font = { bold: true, size: 12 };
  sheet.getCell("A" + totalRow).alignment = { horizontal: "right" };
  sheet.getCell("G" + totalRow).value = { formula: "SUM(G9:G11)" };
  sheet.getCell("G" + totalRow).numFmt = MONEY;
  sheet.getCell("G" + totalRow).font = { bold: true, size: 12 };
  border(sheet.getRow(totalRow), 7);

  const advanceRow = 14;
  sheet.mergeCells("A" + advanceRow + ":F" + advanceRow);
  sheet.getCell("A" + advanceRow).value = "Аванс получен";
  sheet.getCell("A" + advanceRow).alignment = { horizontal: "right" };
  sheet.getCell("G" + advanceRow).value = 15000;
  sheet.getCell("G" + advanceRow).numFmt = MONEY;
  border(sheet.getRow(advanceRow), 7);

  const balanceRow = 15;
  sheet.mergeCells("A" + balanceRow + ":F" + balanceRow);
  sheet.getCell("A" + balanceRow).value = "Остаток к оплате";
  sheet.getCell("A" + balanceRow).font = { bold: true, size: 12 };
  sheet.getCell("A" + balanceRow).alignment = { horizontal: "right" };
  sheet.getCell("G" + balanceRow).value = { formula: "G12-G14" };
  sheet.getCell("G" + balanceRow).numFmt = MONEY;
  sheet.getCell("G" + balanceRow).font = { bold: true, size: 12 };
  sheet.getCell("G" + balanceRow).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFEF3C7" },
  };
  border(sheet.getRow(balanceRow), 7);

  sheet.mergeCells("A17:G17");
  sheet.getCell("A17").value =
    "Работы выполнены в объёме, указанном в колонке «Выполнено». Заказчик принял работы без замечаний.";
  sheet.getCell("A17").alignment = { wrapText: true };
  sheet.getRow(17).height = 30;

  const signRows = [
    ["Исполнитель", "________________ / ________________"],
    ["Заказчик", "________________ / ________________"],
  ];
  let row = 19;

  for (const [label, line] of signRows) {
    sheet.mergeCells("A" + row + ":B" + row);
    sheet.getCell("A" + row).value = label;
    sheet.getCell("A" + row).font = { bold: true, size: 10 };
    sheet.mergeCells("C" + row + ":G" + row);
    sheet.getCell("C" + row).value = line;
    sheet.getCell("C" + row).alignment = { wrapText: true };
    sheet.getRow(row).height = 28;
    row += 1;
  }

  row += 1;
  sheet.mergeCells("A" + row + ":G" + row);
  sheet.getCell("A" + row).value =
    "Это пример структуры и арифметики, а не прайс. Подставьте свои работы, объёмы и цены.";
  sheet.getCell("A" + row).font = { italic: true, size: 9 };
  sheet.getCell("A" + row).alignment = { wrapText: true };

  sheet.pageSetup.printArea = "A1:G" + row;

  return sheet;
}

function buildInstructionSheet(workbook) {
  const sheet = workbook.addWorksheet("Инструкция");

  sheet.columns = [{ width: 5 }, { width: 100 }];

  sheet.mergeCells("A1:B1");
  sheet.getCell("A1").value = "Как заполнить акт выполненных работ";
  sheet.getCell("A1").font = { bold: true, size: 14 };
  sheet.getCell("A1").alignment = { vertical: "middle" };
  sheet.getRow(1).height = 28;

  const steps = [
    [
      "1",
      "Заполните шапку: исполнитель, заказчик, объект, номер и дата акта. В поле «Основание» укажите номер и дату сметы или договора.",
    ],
    [
      "2",
      "Перенесите работы из сметы. В колонке «По смете» оставьте плановый объём, в «Выполнено» впишите фактический.",
    ],
    [
      "3",
      "Проверьте сумму: она считается как «Выполнено × цена». Если фактический объём меньше плана, сумма акта будет меньше.",
    ],
    [
      "4",
      "Впишите полученный аванс в строку «Аванс получен». Остаток к оплате посчитается сам.",
    ],
    [
      "5",
      "Распечатайте акт или отправьте на подпись. Проверьте, что итог акта не больше суммы сметы и не расходится с платежами.",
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
    "В акте объём больше, чем в смете, а изменение никто не согласовал.",
    "Нет основания — непонятно, к какой смете относится акт.",
    "Забыли вычесть аванс: заказчик платит дважды или спорит о сумме.",
    "Итог округлили «примерно» — он не сходится с PDF сметы.",
    "Акт подписан до фактической приёмки — потом нечего предъявить.",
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
    "Хотите акт из сметы без ручного переноса? Соберите смету в редакторе: первые три сметы бесплатно, акт — на «Про».";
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

buildActSheet(workbook);
buildInstructionSheet(workbook);

await mkdir(dirname(target), { recursive: true });
await workbook.xlsx.writeFile(target);

const info = await stat(target);

console.log(
  "Wrote public/templates/akt-vypolnennyh-rabot.xlsx (" + info.size + " bytes)",
);
