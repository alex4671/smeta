import { telegramConfig } from "./config.server";
import type {
  TelegramAnswerCallbackInput,
  TelegramApi,
  TelegramSendDocumentInput,
  TelegramSendMessageInput,
} from "./types";

/**
 * The only module that talks to the Telegram Bot API.
 *
 * It owns the wire format, the timeout and the defensive parsing of an
 * untrusted response. Everything above it sees the TelegramApi interface.
 * Tests and the webhook integration suite replace the whole implementation
 * with a fake, so no test ever opens a socket.
 *
 * No retry lives here. A failed notification is the outbox's to retry; a
 * failed interactive reply is visible to the user and is not retried, because
 * a second copy of the same answer is worse than a lost one.
 */

export const TELEGRAM_API_TIMEOUT_MS = 10_000;

export type TelegramErrorKind =
  | "timeout"
  | "network"
  | "rejected"
  | "server"
  | "not_configured";

export class TelegramApiError extends Error {
  readonly kind: TelegramErrorKind;
  readonly status: number | null;

  constructor(options: {
    kind: TelegramErrorKind;
    message: string;
    status?: number | null;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "TelegramApiError";
    this.kind = options.kind;
    this.status = options.status ?? null;
  }
}

let override: TelegramApi | null = null;

/**
 * Install a fake for a test or a local harness. Production never calls this;
 * the default implementation below is the only one that touches the network.
 */
export function setTelegramApi(api: TelegramApi | null): void {
  override = api;
}

export function telegramApi(): TelegramApi {
  return override ?? httpTelegramApi;
}

function endpoint(method: string): string {
  return (
    telegramConfig().apiBaseUrl + "/bot" + telegramConfig().token + "/" + method
  );
}

function requireToken(): string {
  const token = telegramConfig().token;

  if (!token) {
    throw new TelegramApiError({
      kind: "not_configured",
      message: "The Telegram bot token is not configured.",
    });
  }

  return token;
}

async function readResponse(response: Response): Promise<void> {
  if (!response.ok) {
    throw new TelegramApiError({
      kind: response.status >= 500 ? "server" : "rejected",
      message: "Telegram answered with HTTP " + response.status + ".",
      status: response.status,
    });
  }

  let body: unknown;

  try {
    body = await response.json();
  } catch (error) {
    throw new TelegramApiError({
      kind: "server",
      message: "Telegram returned an unreadable response.",
      status: response.status,
      cause: error,
    });
  }

  if (
    typeof body !== "object" ||
    body === null ||
    (body as { ok?: unknown }).ok !== true
  ) {
    // The provider's description can contain chat data, so it is not kept.
    throw new TelegramApiError({
      kind: "rejected",
      message: "Telegram rejected the request.",
      status: response.status,
    });
  }
}

async function call(
  method: string,
  init: Omit<RequestInit, "signal">,
): Promise<void> {
  requireToken();

  let response: Response;

  try {
    response = await fetch(endpoint(method), {
      ...init,
      signal: AbortSignal.timeout(TELEGRAM_API_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");

    throw new TelegramApiError({
      kind: timedOut ? "timeout" : "network",
      message: timedOut ? "Telegram timed out." : "Telegram was unreachable.",
      cause: error,
    });
  }

  await readResponse(response);
}

async function sendMessage(input: TelegramSendMessageInput): Promise<void> {
  await call("sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: input.chatId,
      text: input.text,
      disable_web_page_preview: true,
      ...(input.replyMarkup ? { reply_markup: input.replyMarkup } : {}),
    }),
  });
}

async function sendDocument(input: TelegramSendDocumentInput): Promise<void> {
  const form = new FormData();
  const bytes = new Uint8Array(input.content.byteLength);

  bytes.set(input.content);
  form.set("chat_id", input.chatId);
  form.set(
    "document",
    new Blob([bytes], { type: "application/pdf" }),
    input.filename,
  );

  if (input.caption) form.set("caption", input.caption);

  await call("sendDocument", { method: "POST", body: form });
}

async function answerCallbackQuery(
  input: TelegramAnswerCallbackInput,
): Promise<void> {
  await call("answerCallbackQuery", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      callback_query_id: input.callbackQueryId,
      ...(input.text ? { text: input.text } : {}),
    }),
  });
}

export const httpTelegramApi: TelegramApi = {
  sendMessage,
  sendDocument,
  answerCallbackQuery,
};
