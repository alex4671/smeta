/**
 * One adapter for an OpenAI-compatible chat-completions endpoint.
 *
 * The model receives the description and the *names* of the owner's catalogue,
 * never client contacts. It must answer with JSON; the schema is validated
 * before anything reaches the preview. Prices are not part of its answer:
 * catalogue prices are joined in by `mapDraftResponse`.
 */
import {
  AI_MAX_LINES,
  AI_MAX_QUESTIONS,
  parseDraftContent,
  type AiDraftInput,
  type AiDraftResponse,
  type AiProvider,
} from "./provider";
import type { AiConfig } from "./config.server";

type FetchLike = typeof fetch;

type CompletionPayload = {
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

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
  "Верни только JSON вида:",
  '{"title":"...","questions":["..."],"lines":[{"priceItemId":"id или null","kind":"work|material","name":"...","unit":"...","quantityMilli":1000,"section":"..."}]}',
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

function tokenNumber(value: unknown): number {
  const number = Number(value);

  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

export function createOpenAiCompatibleProvider(
  config: AiConfig,
  fetchImpl: FetchLike = fetch,
): AiProvider {
  return {
    id: "openai-compatible",
    model: config.model,
    async draftEstimate(input: AiDraftInput): Promise<AiDraftResponse> {
      if (!config.apiKey) throw new Error("AI provider is not configured.");

      const response = await fetchImpl(config.baseUrl + "/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + config.apiKey,
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt(input) },
          ],
        }),
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });

      if (!response.ok) {
        throw new Error("AI provider answered " + response.status + ".");
      }

      const payload = (await response.json()) as CompletionPayload;
      const content = payload.choices?.[0]?.message?.content;

      if (typeof content !== "string" || content.trim().length === 0) {
        throw new Error("AI provider returned an empty answer.");
      }

      let json: unknown;

      try {
        json = JSON.parse(content);
      } catch {
        throw new Error("AI provider returned invalid JSON.");
      }

      const parsed = parseDraftContent(json);

      return {
        ...parsed,
        questions: parsed.questions.slice(0, AI_MAX_QUESTIONS),
        usage: {
          inputTokens: tokenNumber(payload.usage?.prompt_tokens),
          outputTokens: tokenNumber(payload.usage?.completion_tokens),
        },
      };
    },
    parsePriceList: async () => ({
      supported: false,
      reason: "AI-импорт прайса появится в отдельном тикете.",
    }),
    auditEstimate: async () => ({
      supported: false,
      reason: "ИИ-проверка сметы появится в отдельном тикете.",
    }),
  };
}
