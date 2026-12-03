/**
 * The Telegram boundary. Everything above `api.server.ts` works with these
 * plain inputs and never sees a Bot API JSON body, an HTTP status or a token.
 * The fake in tests implements the same interface, so a webhook or a delivery
 * can be exercised without a network call.
 */

export type TelegramInlineButton = {
  text: string;
  callback_data: string;
};

export type TelegramInlineKeyboardMarkup = {
  inline_keyboard: TelegramInlineButton[][];
};

export type TelegramSendMessageInput = {
  chatId: string;
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
};

export type TelegramSendDocumentInput = {
  chatId: string;
  filename: string;
  content: Uint8Array;
  caption?: string;
};

export type TelegramAnswerCallbackInput = {
  callbackQueryId: string;
  text?: string;
};

export interface TelegramApi {
  sendMessage(input: TelegramSendMessageInput): Promise<void>;
  sendDocument(input: TelegramSendDocumentInput): Promise<void>;
  answerCallbackQuery(input: TelegramAnswerCallbackInput): Promise<void>;
}

/** One estimate offered in a bot keyboard. */
export type TelegramEstimateChoice = {
  id: string;
  title: string;
  totalLabel: string;
};
