import type {
  NotificationEventType,
  NotificationPayloads,
} from "../notifications/types";
import type {
  TelegramEstimateChoice,
  TelegramInlineKeyboardMarkup,
} from "./types";

/**
 * The bot's pure vocabulary: code normalisation, command parsing and every
 * message it can send. No database, no HTTP, no React, so the wording and the
 * keyboard contract are unit-testable without a fake.
 */

/** No 0/O or 1/I/L: a code typed from a phone screen stays unambiguous. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const TELEGRAM_LINK_CODE_LENGTH = 10;

export type TelegramCommand =
  | { kind: "start"; code: string | null }
  | { kind: "pdf" }
  | { kind: "remind" }
  | { kind: "stop" }
  | { kind: "help" }
  | { kind: "unknown" };

/** A code is case-insensitive and tolerates spaces and the printed dash. */
export function normalizeTelegramLinkCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]+/g, "");
}

export function isTelegramLinkCodeShape(value: string): boolean {
  if (value.length !== TELEGRAM_LINK_CODE_LENGTH) return false;

  for (const character of value) {
    if (!CODE_ALPHABET.includes(character)) return false;
  }

  return true;
}

/** The display form: five characters, a dash, five characters. */
export function formatTelegramLinkCode(code: string): string {
  if (code.length !== TELEGRAM_LINK_CODE_LENGTH) return code;

  return code.slice(0, 5) + "-" + code.slice(5);
}

export function parseTelegramCommand(
  text: string | null | undefined,
): TelegramCommand {
  const trimmed = (text ?? "").trim();

  if (!trimmed.startsWith("/")) return { kind: "unknown" };

  const [rawCommand, ...rest] = trimmed.split(/\s+/);
  // /pdf@SomeBot is the group form; the username is not part of the command.
  const command = (rawCommand ?? "").slice(1).split("@")[0]?.toLowerCase();
  const argument = rest[0] ? normalizeTelegramLinkCode(rest[0]) : null;

  switch (command) {
    case "start":
      return { kind: "start", code: argument };
    case "pdf":
      return { kind: "pdf" };
    case "remind":
      return { kind: "remind" };
    case "stop":
      return { kind: "stop" };
    case "help":
      return { kind: "help" };
    default:
      return { kind: "unknown" };
  }
}

/** The public @username without the leading @; null when Telegram omits it. */
export function normalizeTelegramUsername(
  raw: string | null | undefined,
): string | null {
  const value = (raw ?? "").trim().replace(/^@+/, "");

  return value.length > 0 ? value.slice(0, 64) : null;
}

function clamp(value: string, max = 3500): string {
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

function titleWithUrl(title: string, url: string): string {
  return "«" + clamp(title, 120) + "»\n" + url;
}

/** One outbox event as a Telegram message. */
export function telegramEventMessage(
  eventType: NotificationEventType,
  payload: NotificationPayloads[NotificationEventType],
): string {
  switch (eventType) {
    case "estimate.viewed": {
      const viewed = payload as NotificationPayloads["estimate.viewed"];

      return clamp(
        "👁 Смету открыли.\n" +
          titleWithUrl(viewed.estimateTitle, viewed.estimateUrl),
      );
    }
    case "estimate.approved": {
      const approved = payload as NotificationPayloads["estimate.approved"];

      return clamp(
        "✅ Смету согласовали.\n" +
          titleWithUrl(approved.estimateTitle, approved.estimateUrl) +
          "\nСумма: " +
          approved.amountLabel +
          (approved.clientName
            ? "\nЗаказчик: " + clamp(approved.clientName, 80)
            : ""),
      );
    }
    case "estimate.rejected": {
      const rejected = payload as NotificationPayloads["estimate.rejected"];

      return clamp(
        "❌ Смету отклонили.\n" +
          titleWithUrl(rejected.estimateTitle, rejected.estimateUrl) +
          "\nПричина: " +
          clamp(rejected.reason, 400),
      );
    }
    case "estimate.question": {
      const question = payload as NotificationPayloads["estimate.question"];

      return clamp(
        "❓ Вопрос по смете.\n" +
          titleWithUrl(question.estimateTitle, question.estimateUrl) +
          "\n" +
          clamp(question.comment, 400),
      );
    }
    case "estimate.message": {
      const message = payload as NotificationPayloads["estimate.message"];

      return clamp(
        "💬 Сообщение по смете.\n" +
          titleWithUrl(message.estimateTitle, message.estimateUrl) +
          (message.clientName
            ? "\nЗаказчик: " + clamp(message.clientName, 80)
            : "") +
          "\n" +
          clamp(message.comment, 400),
      );
    }
    case "payment.received": {
      const payment = payload as NotificationPayloads["payment.received"];

      return clamp(
        "💰 Платёж " +
          payment.amountLabel +
          " получен" +
          (payment.estimateTitle
            ? " по смете «" + clamp(payment.estimateTitle, 120) + "»"
            : "") +
          (payment.methodLabel
            ? "\nСпособ: " + clamp(payment.methodLabel, 80)
            : "") +
          (payment.estimateUrl ? "\n" + payment.estimateUrl : ""),
      );
    }
    case "schedule.due": {
      const reminder = payload as NotificationPayloads["schedule.due"];

      return clamp(
        "⏰ Срок этапа " +
          reminder.dueDateLabel +
          ".\n" +
          titleWithUrl(
            reminder.taskTitle + " · " + reminder.estimateTitle,
            reminder.estimateUrl,
          ),
      );
    }
  }
}

export function telegramWelcomeMessage(): string {
  return (
    "Я бот «Сметы».\n\n" +
    "Чтобы получать уведомления о просмотре, согласовании и оплате, привяжите аккаунт: " +
    "откройте «Аккаунт → Уведомления», нажмите «Привязать Telegram» и отправьте сюда " +
    "команду /start с кодом.\n\n" +
    telegramHelpMessage()
  );
}

export function telegramHelpMessage(): string {
  return (
    "Пришлите описание объекта текстом — соберу черновик сметы по вашему прайсу.\n\n" +
    "Команды:\n" +
    "/pdf — прислать PDF сметы\n" +
    "/remind — подготовить напоминание заказчику\n" +
    "/stop — отвязать этот чат"
  );
}

export function telegramLinkedMessage(already: boolean): string {
  return already
    ? "Этот чат уже привязан к аккаунту. Уведомления приходят сюда."
    : "Готово: чат привязан к аккаунту. Уведомления о просмотре, согласовании и оплате будут приходить сюда.\n\n" +
        telegramHelpMessage();
}

export type TelegramLinkFailure =
  | "invalid_code"
  | "expired_code"
  | "used_code"
  | "chat_taken"
  | "not_private";

export function telegramLinkFailureMessage(
  reason: TelegramLinkFailure,
): string {
  switch (reason) {
    case "chat_taken":
      return "Этот чат уже привязан к другому аккаунту. Сначала отвяжите его командой /stop в том аккаунте.";
    case "not_private":
      return "Привязать аккаунт можно только в личном чате с ботом.";
    case "expired_code":
    case "used_code":
    case "invalid_code":
      return "Код не подошёл или уже истёк. Создайте новый код в настройках аккаунта и отправьте /start с ним.";
  }
}

export function telegramNotLinkedMessage(): string {
  return (
    "Сначала привяжите аккаунт: откройте «Аккаунт → Уведомления», нажмите " +
    "«Привязать Telegram» и отправьте сюда /start с кодом."
  );
}

export function telegramStoppedMessage(): string {
  return "Готово: Telegram отвязан. Уведомления сюда больше не приходят.";
}

export function telegramNoEstimatesMessage(): string {
  return "У вас пока нет смет. Создайте смету в приложении и повторите команду.";
}

export function telegramPdfPickerMessage(): string {
  return "Выберите смету — пришлю PDF.";
}

export function telegramReminderPickerMessage(): string {
  return "Выберите смету — подготовлю текст напоминания.";
}

export function telegramNoShareLinkMessage(): string {
  return "У этой сметы нет активной ссылки. Создайте ссылку в редакторе и повторите команду.";
}

export function telegramUnknownMessage(): string {
  return "Неизвестная команда.\n\n" + telegramHelpMessage();
}

export function telegramVoiceUnsupportedMessage(): string {
  return (
    "Голосовые сообщения пока не поддерживаются: в проекте нет распознавания речи. " +
    "Пришлите описание объекта текстом — соберу черновик сметы по вашему прайсу."
  );
}

export function telegramDraftCreatedMessage(input: {
  title: string;
  totalLabel: string;
  url: string;
  questions: readonly string[];
  proposedCount: number;
}): string {
  const questions =
    input.questions.length > 0
      ? "\n\nУточните, если нужно:\n" +
        input.questions
          .map((question) => "— " + clamp(question, 300))
          .join("\n")
      : "";
  const proposed =
    input.proposedCount > 0
      ? "\n\nНовых позиций без цены: " +
        input.proposedCount +
        ". Они добавлены с ценой 0 — укажите цену в приложении."
      : "";

  return (
    "🤖 ИИ-черновик сметы готов: «" +
    clamp(input.title, 120) +
    "» на " +
    input.totalLabel +
    ".\n\n" +
    "Это черновик: проверьте строки и цены. Заказчику ничего не отправлено.\n" +
    input.url +
    proposed +
    questions
  );
}

export function telegramDraftEmptyMessage(
  questions: readonly string[],
): string {
  const list =
    questions.length > 0
      ? "\n\n" +
        questions.map((question) => "— " + clamp(question, 300)).join("\n")
      : "";

  return (
    "Не удалось выделить позиции из описания. Пришлите больше деталей: комнаты, площади, работы и материалы." +
    list
  );
}

export function telegramDraftQuotaMessage(input: { limit: number }): string {
  return (
    "Лимит ИИ-черновиков на этот месяц исчерпан: 0 из " +
    input.limit +
    ". Смету можно собрать вручную в редакторе или повысить тариф."
  );
}

export function telegramDraftEstimateLimitMessage(limit: number): string {
  return (
    "На бесплатном тарифе можно создать до " +
    limit +
    " смет. Черновик не сохранён — удалите лишнюю смету или повысьте тариф."
  );
}

export function telegramDraftRateLimitedMessage(): string {
  return "Слишком много черновиков подряд. Подождите немного и пришлите описание ещё раз.";
}

export function telegramDraftDuplicateMessage(
  estimateUrl: string | null,
): string {
  return estimateUrl
    ? "Это описание уже обработано. Черновик здесь: " + estimateUrl
    : "Это сообщение уже обрабатывается. Дождитесь ответа и не отправляйте его повторно.";
}

export function telegramDraftFailedMessage(): string {
  return (
    "Не удалось собрать черновик: сервис ИИ не ответил. Текст не сохранён — " +
    "пришлите описание ещё раз через минуту."
  );
}

export function telegramDocumentCaption(input: {
  title: string;
  totalLabel: string;
}): string {
  return (
    "Смета «" + clamp(input.title, 120) + "» на сумму " + input.totalLabel + "."
  );
}

export function telegramReminderMessage(input: {
  title: string;
  totalLabel: string;
  url: string;
}): string {
  return (
    "Напоминание заказчику по смете «" +
    clamp(input.title, 120) +
    "» на сумму " +
    input.totalLabel +
    ":\n\n" +
    "«Здравствуйте! Напоминаю про смету «" +
    clamp(input.title, 120) +
    "»: " +
    input.url +
    "»\n\n" +
    "Перешлите это сообщение заказчику."
  );
}

function buttonLabel(choice: TelegramEstimateChoice): string {
  const title =
    choice.title.length > 32 ? choice.title.slice(0, 31) + "…" : choice.title;

  return title + " · " + choice.totalLabel;
}

export function telegramEstimateKeyboard(
  kind: "pdf" | "remind",
  estimates: readonly TelegramEstimateChoice[],
): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: estimates.map((estimate) => [
      {
        text: buttonLabel(estimate),
        callback_data: kind + ":" + estimate.id,
      },
    ]),
  };
}

export type TelegramCallbackAction =
  | { kind: "pdf"; estimateId: string }
  | { kind: "remind"; estimateId: string }
  | null;

const CALLBACK_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** Parse the inline-button payload; a foreign or malformed one is ignored. */
export function parseTelegramCallback(
  data: string | null | undefined,
): TelegramCallbackAction {
  const value = (data ?? "").trim();
  const separator = value.indexOf(":");

  if (separator < 0) return null;

  const kind = value.slice(0, separator);
  const estimateId = value.slice(separator + 1);

  if (kind !== "pdf" && kind !== "remind") return null;
  if (!CALLBACK_ID_PATTERN.test(estimateId)) return null;

  return { kind, estimateId };
}
