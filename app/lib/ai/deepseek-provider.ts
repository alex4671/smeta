/**
 * The DeepSeek adapter, built on the Vercel AI SDK.
 *
 * The model receives the description and the *names* of the owner's catalogue,
 * never client contacts. `generateText` with a structured output schema makes
 * the SDK request JSON and validate the answer before it reaches the preview.
 * Prices are not part of its answer: catalogue prices are joined in by
 * `mapDraftResponse`.
 */
import { generateText, Output, type LanguageModelUsage } from "ai";
import { createDeepSeek } from "@ai-sdk/deepseek";

import {
  AI_AUDIT_MAX_GAPS,
  AI_AUDIT_MAX_QUESTIONS,
  AI_MAX_LINES,
  AI_MAX_QUESTIONS,
  auditObjectSchema,
  draftObjectSchema,
  estimateImportColumnsObjectSchema,
  parseAuditContent,
  parseDraftContent,
  parseEstimateFileContent,
  parseSalesFollowUpResponse,
  salesFollowUpObjectSchema,
  type AiAuditDocument,
  type AiAuditResponse,
  type AiDraftInput,
  type AiEstimateFileResult,
  type AiDraftResponse,
  type AiProvider,
  type AiSalesFollowUpInput,
  type AiSalesFollowUpResponse,
} from "./provider";
import type { AiConfig } from "./config.server";

function compactCatalogue(input: AiDraftInput): string {
  return JSON.stringify(
    input.priceItems.map((item) => ({
      id: item.id,
      kind: item.kind,
      name: item.name,
      unit: item.unit,
      category: item.category,
    })),
  );
}

const SYSTEM_PROMPT = [
  "Ты помощник частной строительной бригады.",
  "Собери черновик сметы из описания объекта и прайс-листа.",
  "Верни только JSON с полями title, questions и lines.",
  "Правила:",
  "1. Для позиции из прайса обязательно верни её priceItemId, а name, unit и kind возьми из прайса.",
  "2. Если позиции нет в прайсе, верни priceItemId: null, придумай короткое название и единицу, но НИКОГДА не возвращай цену.",
  "3. quantityMilli — целое количество в тысячных: 12.5 = 12500.",
  '4. Задай 2–3 коротких уточняющих вопроса, если ответов ещё нет. Если ответы переданы, верни "questions": [].',
  "5. Не добавляй персональные данные, телефоны, адреса и имена заказчика.",
  "6. Не больше " + AI_MAX_LINES + " строк.",
].join("\n");

function userPrompt(input: AiDraftInput): string {
  return [
    "Описание объекта:",
    input.description,
    input.answers.trim().length > 0
      ? "Ответы на уточняющие вопросы:\n" + input.answers
      : "Уточняющих ответов пока нет.",
    "Прайс-лист (только id, вид, название, единица, категория):",
    compactCatalogue(input),
  ].join("\n\n");
}

const AUDIT_SYSTEM_PROMPT = [
  "Ты проверяешь смету частной строительной бригады.",
  "Задача: задать подрядчику уточняющие вопросы и назвать возможные пропуски.",
  "Верни только JSON с полями gaps и questions.",
  "Правила:",
  "1. НИКОГДА не называй цены, суммы, проценты и расценки: в отчёте деньги берутся только из прайса и регионального индекса.",
  "2. Не повторяй уже известные находки из factKinds и assumptionKinds.",
  "3. Не добавляй имена, телефоны, адреса и другие персональные данные.",
  "4. gaps — до " +
    AI_AUDIT_MAX_GAPS +
    ", questions — до " +
    AI_AUDIT_MAX_QUESTIONS +
    ".",
  "5. Пиши коротко и по-русски, без выдуманных работ и объёмов.",
].join("\n");

function auditUserPrompt(input: AiAuditDocument): string {
  return [
    "Строки сметы (номер, название, единица, количество в тысячных, раздел, позиция прайса):",
    JSON.stringify(input.lines),
    input.regionName ? "Регион: " + input.regionName : "Регион не указан.",
    "Уже найдено (не повторяй):",
    "факты: " + (input.factKinds.join(", ") || "нет"),
    "предположения: " + (input.assumptionKinds.join(", ") || "нет"),
  ].join("\n\n");
}

const ESTIMATE_IMPORT_SYSTEM_PROMPT = [
  "Ты размечаешь колонки старой сметы частной строительной бригады.",
  "Тебе дают ТОЛЬКО строку заголовков. Строк сметы, цен и данных заказчика у тебя нет и они не нужны.",
  "Верни только JSON с полями name, unit, quantity, price, section, kind.",
  "Каждое поле — индекс колонки с нуля или null, если такой колонки нет.",
  "Правила:",
  "1. name — название работы или материала.",
  "2. unit — единица измерения.",
  "3. quantity — количество или объём.",
  "4. price — цена за единицу, а не сумма строки.",
  "5. section — раздел или этап, если он есть отдельной колонкой.",
  "6. kind — колонка вида «работа/материал», если она есть.",
  "7. Не придумывай колонки, которых нет в заголовках.",
].join("\n");

function estimateImportUserPrompt(headers: readonly string[]): string {
  return (
    "Заголовки колонок (нумерация с нуля):\n" +
    JSON.stringify(headers.map((header, index) => ({ index, header })))
  );
}

const SALES_FOLLOW_UP_SYSTEM_PROMPT = [
  "Ты помогаешь частной строительной бригаде вежливо напомнить заказчику о смете.",
  "Верни только JSON с полем message.",
  "Правила:",
  "1. Два-три коротких предложения, без давления и срочности.",
  "2. Используй только переданные факты: имя, название сметы, объект, сумму и имя бригады.",
  "3. НИКОГДА не выдумывай скидки, акции, сроки, гарантии, изменения цены и другие обещания.",
  "4. Не добавляй ссылки, телефоны, email и адреса: ссылку добавит сервер.",
  "5. Если имя заказчика есть, обратись по имени; если нет — начни с «Здравствуйте!».",
  "6. Предложи задать вопросы или согласовать смету; не дави и не угрожай.",
].join("\n");

function salesFollowUpUserPrompt(input: AiSalesFollowUpInput): string {
  return JSON.stringify({
    contractorName: input.contractorName,
    clientName: input.clientName,
    estimateTitle: input.estimateTitle,
    objectName: input.objectName,
    amountLabel: input.amountLabel,
    daysSinceView: input.daysSinceView,
  });
}

function tokenNumber(value: number | undefined): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

function usageFrom(usage: LanguageModelUsage): {
  inputTokens: number;
  outputTokens: number;
} {
  return {
    inputTokens: tokenNumber(usage.inputTokens),
    outputTokens: tokenNumber(usage.outputTokens),
  };
}

export function createDeepSeekProvider(
  config: AiConfig,
  deps: { fetchImpl?: typeof fetch } = {},
): AiProvider {
  if (!config.apiKey) throw new Error("AI provider is not configured.");

  const deepseek = createDeepSeek({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    fetch: deps.fetchImpl,
  });

  return {
    id: "deepseek",
    model: config.model,
    async draftEstimate(input: AiDraftInput): Promise<AiDraftResponse> {
      const result = await generateText({
        model: deepseek(config.model),
        system: SYSTEM_PROMPT,
        prompt: userPrompt(input),
        temperature: 0.2,
        maxRetries: 1,
        timeout: config.requestTimeoutMs,
        output: Output.object({ schema: draftObjectSchema }),
        providerOptions: { deepseek: { thinking: { type: "disabled" } } },
      });
      const parsed = parseDraftContent(result.output);

      return {
        ...parsed,
        questions: parsed.questions.slice(0, AI_MAX_QUESTIONS),
        usage: usageFrom(result.usage),
      };
    },
    async draftSalesFollowUp(
      input: AiSalesFollowUpInput,
    ): Promise<AiSalesFollowUpResponse> {
      const result = await generateText({
        model: deepseek(config.model),
        system: SALES_FOLLOW_UP_SYSTEM_PROMPT,
        prompt: salesFollowUpUserPrompt(input),
        temperature: 0.3,
        maxRetries: 1,
        timeout: config.requestTimeoutMs,
        output: Output.object({ schema: salesFollowUpObjectSchema }),
        providerOptions: { deepseek: { thinking: { type: "disabled" } } },
      });

      return parseSalesFollowUpResponse({
        ...result.output,
        usage: usageFrom(result.usage),
      });
    },
    parsePriceList: async () => ({
      supported: false,
      reason: "AI-импорт прайса появится в отдельном тикете.",
    }),
    async auditEstimate(
      input,
    ): Promise<AiAuditResponse | { supported: false; reason: string }> {
      if (!input.audit) {
        return {
          supported: false,
          reason: "Для проверки нужен разобранный документ.",
        };
      }

      const result = await generateText({
        model: deepseek(config.model),
        system: AUDIT_SYSTEM_PROMPT,
        prompt: auditUserPrompt(input.audit),
        temperature: 0.2,
        maxRetries: 1,
        timeout: config.requestTimeoutMs,
        output: Output.object({ schema: auditObjectSchema }),
        providerOptions: { deepseek: { thinking: { type: "disabled" } } },
      });
      const parsed = parseAuditContent(result.output);

      return {
        ...parsed,
        usage: usageFrom(result.usage),
      };
    },
    // The configured model is text-only: it never receives the image bytes.
    // Claiming to recognise a plan would be a lie, so this adapter reports
    // "unsupported" and the page keeps the manual room form in reach.
    parseFloorPlan: async () => ({
      supported: false,
      reason:
        "Распознавание фото и PDF пока недоступно: модель не получает изображение. Введите комнаты вручную — файл останется справочником.",
    }),
    // Only the header labels are sent. The model maps columns; the server
    // reads every quantity and price from the user's own cells.
    async parseEstimateFile(input): Promise<AiEstimateFileResult> {
      if (input.headers.length === 0) {
        return {
          supported: false,
          reason: "В файле нет строки заголовков для разметки колонок.",
        };
      }

      const result = await generateText({
        model: deepseek(config.model),
        system: ESTIMATE_IMPORT_SYSTEM_PROMPT,
        prompt: estimateImportUserPrompt(input.headers),
        temperature: 0,
        maxRetries: 1,
        timeout: config.requestTimeoutMs,
        output: Output.object({
          schema: estimateImportColumnsObjectSchema,
        }),
        providerOptions: { deepseek: { thinking: { type: "disabled" } } },
      });

      return {
        columns: parseEstimateFileContent(result.output),
        usage: usageFrom(result.usage),
      };
    },
  };
}
