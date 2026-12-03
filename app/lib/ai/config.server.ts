/**
 * AI configuration, read once per call from the server environment.
 *
 * The provider is OpenAI-compatible: any endpoint that accepts
 * `POST /chat/completions` with a bearer key works. Without a key the app uses the
 * deterministic local provider, so development and the whole unit suite never
 * need a model or a network.
 */
export type AiConfig = {
  baseUrl: string;
  apiKey: string | null;
  model: string;
  requestTimeoutMs: number;
  /** Integer micro-rubles (1 RUB = 1 000 000) per million tokens. */
  inputPriceMicrosPerMillion: number;
  outputPriceMicrosPerMillion: number;
};

function text(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";

  return trimmed.length > 0 ? trimmed : fallback;
}

function integer(
  value: string | undefined,
  fallback: number,
  minimum: number,
): number {
  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : fallback;
}

export function aiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const apiKey = env.AI_API_KEY?.trim() ?? "";

  return {
    baseUrl: text(env.AI_BASE_URL, "https://api.openai.com/v1").replace(
      /\/+$/u,
      "",
    ),
    apiKey: apiKey.length > 0 ? apiKey : null,
    model: text(env.AI_MODEL, "gpt-4o-mini"),
    requestTimeoutMs: integer(env.AI_REQUEST_TIMEOUT_MS, 45_000, 1_000),
    inputPriceMicrosPerMillion: integer(
      env.AI_INPUT_PRICE_MICROS_PER_MILLION,
      15_000_000,
      0,
    ),
    outputPriceMicrosPerMillion: integer(
      env.AI_OUTPUT_PRICE_MICROS_PER_MILLION,
      60_000_000,
      0,
    ),
  };
}

/** Cost in integer micro-rubles, rounded down like the rest of the money code. */
export function aiCostMicros(
  usage: { inputTokens: number; outputTokens: number },
  config: AiConfig,
): number {
  const input =
    BigInt(Math.max(0, Math.trunc(usage.inputTokens))) *
    BigInt(config.inputPriceMicrosPerMillion);
  const output =
    BigInt(Math.max(0, Math.trunc(usage.outputTokens))) *
    BigInt(config.outputPriceMicrosPerMillion);
  const total = (input + output) / 1_000_000n;

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("AI call cost is outside the safe integer range.");
  }

  return Number(total);
}
