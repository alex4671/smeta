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
  parseAuditContent,
  parseDraftContent,
  type AiAuditDocument,
  type AiAuditResponse,
  type AiDraftInput,
  type AiDraftResponse,
  type AiProvider,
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
  };
}
