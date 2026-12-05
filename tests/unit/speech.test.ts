import { describe, expect, it } from "vitest";

import {
  SPEECH_UNAVAILABLE,
  speechErrorMessage,
} from "../../app/lib/utils/speech";

/**
 * The voice button is an enhancement over the textarea. When the browser
 * refuses a dictation the page must say what to fix, because the recognizer
 * ends silently otherwise and the button looks broken.
 */
describe("speechErrorMessage", () => {
  it("points a denied microphone at the site settings", () => {
    for (const code of ["not-allowed", "service-not-allowed"]) {
      expect(speechErrorMessage(code)).toContain("Разрешите микрофон");
      expect(speechErrorMessage(code)).toContain("настройках сайта");
    }
  });

  it("separates missing hardware, an offline service and silence", () => {
    expect(speechErrorMessage("audio-capture")).toContain("Микрофон не найден");
    expect(speechErrorMessage("network")).toContain("интернет");
    expect(speechErrorMessage("no-speech")).toContain("Речь не распознана");
  });

  it("says nothing when the session was cancelled on purpose", () => {
    expect(speechErrorMessage("aborted")).toBeNull();
  });

  it("falls back to a retry hint for unknown codes", () => {
    for (const code of ["", "language-not-supported", "future-code"]) {
      const message = speechErrorMessage(code);

      expect(message).not.toBeNull();
      expect(message).toContain("Попробуйте ещё раз");
    }
  });
});

describe("SPEECH_UNAVAILABLE", () => {
  it("keeps the textarea as the fallback", () => {
    expect(SPEECH_UNAVAILABLE).toContain("введите текст");
    expect(SPEECH_UNAVAILABLE).toContain("надиктовать");
  });
});
