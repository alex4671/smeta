/**
 * The browser's speech recognizer reports failures as machine codes. The page
 * shows what the person can do about the one that actually happened, because
 * a denied microphone and an offline recognizer need different fixes.
 */
export const SPEECH_UNAVAILABLE =
  "Голосовой ввод недоступен в этом браузере — введите текст. В Chrome можно надиктовать описание кнопкой микрофона.";

export function speechErrorMessage(code: string): string | null {
  switch (code) {
    case "aborted":
      // The person or the page stopped the session; there is nothing to fix.
      return null;

    case "not-allowed":
    case "service-not-allowed":
      return "Браузер не даёт доступ к микрофону. Разрешите микрофон в настройках сайта (значок слева от адреса) и нажмите «Надиктовать» ещё раз.";

    case "audio-capture":
      return "Микрофон не найден. Проверьте, что он подключён, и попробуйте ещё раз.";

    case "network":
      return "Сервис распознавания речи недоступен. Проверьте интернет и попробуйте ещё раз.";

    case "no-speech":
      return "Речь не распознана. Нажмите «Надиктовать» и говорите ближе к микрофону.";

    default:
      return "Не удалось распознать речь. Попробуйте ещё раз или введите текст.";
  }
}
