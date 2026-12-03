/**
 * Deterministic draft provider for development, tests and a missing API key.
 *
 * It is deliberately simple: match the words of the description against the
 * owner's catalogue, take a nearby quantity, and propose an unmatched phrase
 * as a new position without a price. The same input always produces the same
 * output, so route and e2e tests never need a network or a model.
 */
import { guessEstimateColumns } from "./estimate-import";
import {
  AI_MAX_LINES,
  type AiAuditDocument,
  type AiAuditResponse,
  type AiDraftInput,
  type AiDraftResponse,
  type AiPriceItem,
  type AiProvider,
  type AiRawDraftLine,
  type AiSalesFollowUpInput,
  type AiSalesFollowUpResponse,
} from "./provider";

const STOPWORDS = new Set([
  "работы",
  "работ",
  "ремонт",
  "квартир",
  "квартиры",
  "объект",
  "объекта",
  "нужно",
  "надо",
  "сделать",
  "смета",
  "смету",
  "материалы",
  "материал",
  "и",
  "в",
  "на",
  "с",
  "по",
]);

const MATERIAL_WORDS = [
  "плитк",
  "керамогранит",
  "обои",
  "краск",
  "грунт",
  "плинтус",
  "штукатур",
  "шпакл",
  "материал",
];

type QuantityPair = {
  position: number;
  quantityMilli: number;
  unit: string;
};

function normalize(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}.,%]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(value: string): string[] {
  return normalize(value)
    .split(" ")
    .filter((word) => word.length > 0);
}

/** A crude shared root: enough for Russian noun/adjective endings. */
function root(word: string): string {
  return word.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 5);
}

function significantItemRoots(item: AiPriceItem): string[] {
  const source = words(item.name).filter(
    (word) =>
      word.length >= 4 && !STOPWORDS.has(word) && !/^\d+([.,]\d+)?$/.test(word),
  );

  return [...new Set(source.map(root))].filter((value) => value.length >= 4);
}

function tokenMatches(left: string, right: string): boolean {
  const a = root(left);
  const b = root(right);

  if (a.length < 4 || b.length < 4) return false;
  if (a === b) return true;

  return a.startsWith(b) || b.startsWith(a) || a.slice(0, 4) === b.slice(0, 4);
}

function itemMatches(
  item: AiPriceItem,
  descriptionWords: readonly string[],
): boolean {
  const roots = significantItemRoots(item);

  if (roots.length === 0) return false;

  return roots.every((itemRoot) =>
    descriptionWords.some((word) => tokenMatches(itemRoot, word)),
  );
}

function canonicalUnit(value: string): string {
  const unit = value
    .toLocaleLowerCase("ru-RU")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (["м2", "м²", "кв м", "квм", "квадратный метр"].includes(unit)) {
    return "м²";
  }

  if (["м п", "мп", "п м", "пм", "погонный метр"].includes(unit)) {
    return "м.п.";
  }

  if (["шт", "штука", "штук"].includes(unit)) return "шт.";
  if (["компл", "комплект"].includes(unit)) return "компл.";

  return unit;
}

const QUANTITY_PATTERN =
  /(\d+(?:[.,]\d+)?)\s*(м²|м2|кв\.?\s*м|м\.?\s*п\.?|п\.?\s*м\.?|шт\.?|кг|компл\.?|л)(?=$|[\s.,;:!?)])/giu;

function quantityPairs(normalized: string): QuantityPair[] {
  const pairs: QuantityPair[] = [];

  for (const match of normalized.matchAll(QUANTITY_PATTERN)) {
    const rawNumber = match[1].replace(",", ".");
    const number = Number(rawNumber);

    if (!Number.isFinite(number) || number < 0) continue;

    pairs.push({
      position: match.index ?? 0,
      quantityMilli: Math.round(number * 1_000),
      unit: canonicalUnit(match[2]),
    });
  }

  return pairs;
}

function itemPosition(item: AiPriceItem, normalized: string): number {
  for (const word of words(item.name)) {
    if (word.length < 4) continue;

    const index = normalized.indexOf(word);

    if (index >= 0) return index;
  }

  return 0;
}

function quantityFor(
  item: AiPriceItem,
  normalized: string,
  pairs: readonly QuantityPair[],
): number | null {
  const unit = canonicalUnit(item.unit);
  const compatible = pairs.filter((pair) => pair.unit === unit);

  if (compatible.length > 0) {
    const position = itemPosition(item, normalized);
    const after = compatible.filter((pair) => pair.position >= position);

    if (after.length > 0) {
      return after.reduce((first, pair) =>
        pair.position < first.position ? pair : first,
      ).quantityMilli;
    }

    return compatible.reduce((last, pair) =>
      pair.position > last.position ? pair : last,
    ).quantityMilli;
  }

  // The object's area is a fair default for an area-based work when the
  // description states it once at the top.
  if (unit === "м²") {
    const area = pairs.find((pair) => pair.unit === "м²");

    if (area) return area.quantityMilli;
  }

  return null;
}

function sectionFor(item: AiPriceItem): string {
  if (item.category.trim().length > 0) return item.category.trim();

  return item.kind === "material" ? "Материалы" : "Работы";
}

function isMaterialPhrase(phrase: string): boolean {
  const normalized = normalize(phrase);

  return MATERIAL_WORDS.some((word) => normalized.includes(word));
}

/**
 * A sentence with a quantity but no catalogue match is the model's "unknown
 * position": propose its name and unit, but never a price.
 */
function proposedLines(
  description: string,
  matchedNames: ReadonlySet<string>,
): AiRawDraftLine[] {
  const lines: AiRawDraftLine[] = [];
  const sentences = description.split(/[.,;\n]+/u);

  for (const sentence of sentences) {
    const normalized = normalize(sentence);
    const pair = quantityPairs(normalized)[0];

    if (!pair) continue;

    const beforeQuantity = sentence.split(/\d/u)[0];
    const name = beforeQuantity
      .replace(/^\s*(и|а|также|ещё|еще|нужно|надо)\s+/iu, "")
      .replace(/[,\s]+$/u, "")
      .trim();

    if (name.length < 3 || name.length > 100) continue;

    const normalizedName = normalize(name);

    if (matchedNames.has(normalizedName)) continue;

    // The opening sentence usually names the object («Ремонт квартиры 60 м²»),
    // not a line of work; a noun with no action is not a new position either.
    if (
      /(ремонт|квартир|объект|помещен)/u.test(normalizedName) &&
      !/(уклад|монтаж|демонтаж|покрас|штукатур|шпакл|поклей|установ)/u.test(
        normalizedName,
      )
    ) {
      continue;
    }

    lines.push({
      priceItemId: null,
      kind: isMaterialPhrase(name) ? "material" : "work",
      name,
      unit: pair.unit,
      quantityMilli: pair.quantityMilli,
      section: "Новые позиции",
    });

    if (lines.length >= AI_MAX_LINES) break;
  }

  return lines;
}

function clarifyingQuestions(description: string, answers: string): string[] {
  if (answers.trim().length > 0) return [];

  const normalized = normalize(description);
  const questions: string[] = [];

  if (!/\d/u.test(normalized) || !/(м2|м²|кв)/u.test(normalized)) {
    questions.push("Какая площадь объекта и отдельных помещений?");
  }

  if (!/(стен|пол|потолок|поверхност|комнат)/u.test(normalized)) {
    questions.push("Какие поверхности и комнаты входят в работы?");
  }

  if (
    !/(материал|плитк|обои|краск|керамогранит|грунт|плинтус)/u.test(normalized)
  ) {
    questions.push("Какие материалы и уровень отделки использовать?");
  }

  if (questions.length < 2) {
    questions.push("Уточните сроки и этапы работ.");
  }

  if (questions.length < 2) {
    questions.push("Нужен ли вывоз мусора и защита поверхностей?");
  }

  return questions.slice(0, 3);
}

function titleFor(description: string): string {
  const first = description.split(/[:.,;\n]/u)[0]?.trim() ?? "";

  return (first.length > 0 ? first : "Смета из описания").slice(0, 120);
}

export function localDraft(input: AiDraftInput): AiDraftResponse {
  const normalized = normalize(input.description);
  const descriptionWords = words(input.description);
  const pairs = quantityPairs(normalized);
  const matched: Array<{ line: AiRawDraftLine; position: number }> = [];
  const matchedNames = new Set<string>();

  for (const item of input.priceItems) {
    if (matched.length >= AI_MAX_LINES) break;
    if (!itemMatches(item, descriptionWords)) continue;

    const quantity = quantityFor(item, normalized, pairs);

    if (quantity === null || quantity === 0) continue;

    matched.push({
      line: {
        priceItemId: item.id,
        kind: item.kind,
        name: item.name,
        unit: item.unit,
        quantityMilli: quantity,
        section: sectionFor(item),
      },
      position: itemPosition(item, normalized),
    });
    matchedNames.add(normalize(item.name));
  }

  // Follow the description's order, not the catalogue's alphabetical order.
  matched.sort((left, right) => left.position - right.position);

  const proposed =
    input.answers.trim().length > 0
      ? proposedLines(input.description, matchedNames)
      : [];
  const lines = [...matched.map((entry) => entry.line), ...proposed].slice(
    0,
    AI_MAX_LINES,
  );
  const outputText = lines.map((line) => line.name + " " + line.unit).join(" ");

  return {
    title: titleFor(input.description),
    questions: clarifyingQuestions(input.description, input.answers),
    lines,
    usage: {
      inputTokens: Math.ceil(
        (input.description.length + input.answers.length) / 4,
      ),
      outputTokens: Math.ceil(outputText.length / 4),
    },
  };
}

/**
 * The deterministic audit provider.
 *
 * The facts, duplicates and price comparisons already come from the audit
 * engine, so this provider only adds the questions a contractor would ask.
 * It never produces a price: its answer has no money field at all.
 */
export function localAudit(input: AiAuditDocument): AiAuditResponse {
  const questions: string[] = [];
  const names = input.lines.map((line) => normalize(line.name));
  const hasMaterial = names.some((name) =>
    /(материал|плитк|керамогранит|обои|краск|грунт|ламинат|плинтус|кабел|труб|гипсокартон)/u.test(
      name,
    ),
  );
  const hasPrep = names.some((name) =>
    /(демонтаж|снос|разбор|штукатур|шпакл|стяжк|грунт)/u.test(name),
  );
  const hasUnit = input.lines.some((line) => line.unit.trim().length > 0);
  const hasSection = input.lines.some((line) => line.section.trim().length > 0);

  if (input.lines.length === 0) {
    return {
      gaps: [
        {
          name: "Пустая смета",
          reason: "В документе нет ни одной строки для проверки.",
          lineRefs: [],
        },
      ],
      questions: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    };
  }

  if (!hasMaterial) {
    questions.push(
      "Входят ли материалы в цену работ или их нужно добавить отдельными строками?",
    );
  }

  if (!hasPrep) {
    questions.push(
      "Нужны ли демонтаж и подготовка поверхностей перед чистовыми работами?",
    );
  }

  if (!hasUnit) {
    questions.push("Уточните единицы измерения: за что указана цена?");
  }

  if (!hasSection) {
    questions.push("Разделите работы по разделам или этапам?");
  }

  if (questions.length === 0) {
    questions.push("Уточните сроки и условия оплаты по этой смете.");
  }

  const text = input.lines.map((line) => line.name + " " + line.unit).join(" ");

  return {
    gaps: [],
    questions: questions.slice(0, 3),
    usage: {
      inputTokens: Math.ceil(text.length / 4),
      outputTokens: Math.ceil(questions.join(" ").length / 4),
    },
  };
}

/**
 * Label the header row with the same deterministic rules the importer uses.
 * No data row is part of the input, so the local provider has nothing to leak.
 */
export function localEstimateColumns(
  headers: readonly string[],
): ReturnType<typeof guessEstimateColumns> {
  return guessEstimateColumns(headers);
}

/**
 * The deterministic follow-up wording. It repeats only the facts the server
 * passed in — name, title, object and amount — and never adds a price change,
 * a deadline or a discount. The real share link is appended by the caller.
 */
export function localSalesFollowUp(
  input: AiSalesFollowUpInput,
): AiSalesFollowUpResponse {
  const greeting = input.clientName
    ? "Здравствуйте, " + input.clientName + "!"
    : "Здравствуйте!";
  const object = input.objectName
    ? " по объекту «" + input.objectName + "»"
    : "";
  const message =
    greeting +
    " Вы открывали смету «" +
    input.estimateTitle +
    "»" +
    object +
    " на " +
    input.amountLabel +
    ". Если остались вопросы — напишите, подскажу, что входит в цену и какие сроки. Если всё подходит, смету можно согласовать.";
  const inputText = [
    input.clientName ?? "",
    input.estimateTitle,
    input.objectName ?? "",
    input.amountLabel,
    input.contractorName ?? "",
  ].join(" ");

  return {
    message,
    usage: {
      inputTokens: Math.ceil(inputText.length / 4),
      outputTokens: Math.ceil(message.length / 4),
    },
  };
}

export function createLocalProvider(): AiProvider {
  return {
    id: "local",
    model: "deterministic-local",
    draftEstimate: async (input) => localDraft(input),
    draftSalesFollowUp: async (input) => localSalesFollowUp(input),
    parsePriceList: async () => ({
      supported: false,
      reason: "AI-импорт прайса появится в отдельном тикете.",
    }),
    auditEstimate: async (input) =>
      input.audit
        ? localAudit(input.audit)
        : {
            supported: false,
            reason: "Для проверки нужен разобранный документ.",
          },
    // The deterministic provider reads text, not pixels or PDF geometry.
    // Pretending otherwise would be computer-vision theatre, so the page
    // offers manual room entry beside the uploaded reference file.
    parseFloorPlan: async () => ({
      supported: false,
      reason:
        "Локальный провайдер не читает фото и PDF. Введите комнаты вручную — загруженный файл останется справочником.",
    }),
    // The local provider can label a text table honestly: it uses the same
    // header hints as the parser and returns only column indexes.
    parseEstimateFile: async (input) => {
      const columns = guessEstimateColumns(input.headers);
      const inputText = input.headers.join(" ");
      const outputText = Object.values(columns).join(" ");

      return {
        columns,
        usage: {
          inputTokens: Math.ceil(inputText.length / 4),
          outputTokens: Math.ceil(outputText.length / 4),
        },
      };
    },
  };
}
