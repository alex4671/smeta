import { describe, expect, it } from "vitest";

import { oauthStatusMessage } from "../../app/lib/auth/oauth-errors";

describe("oauthStatusMessage", () => {
  it("is null when the query carries no OAuth state", () => {
    expect(oauthStatusMessage(null, null)).toBeNull();
    expect(oauthStatusMessage(null, "access_denied")).toBeNull();
  });

  it("maps every known callback error to its copy", () => {
    expect(oauthStatusMessage("error", "access_denied")).toBe(
      "Вход через Яндекс отменён.",
    );
    expect(oauthStatusMessage("error", "state_mismatch")).toBe(
      "Попытка входа истекла или была прервана. Повторите попытку.",
    );
    expect(oauthStatusMessage("error", "account_not_linked")).toContain(
      "уже существует",
    );
  });

  it("falls back for an unknown or missing callback error", () => {
    const fallback =
      "Не удалось завершить вход через Яндекс. Повторите попытку или войдите по паролю.";

    expect(oauthStatusMessage("error", "something-new")).toBe(fallback);
    expect(oauthStatusMessage("error", null)).toBe(fallback);
  });

  it("maps the app's own status values", () => {
    expect(oauthStatusMessage("rate-limited", null)).toContain(
      "Слишком много попыток входа",
    );
    expect(oauthStatusMessage("unavailable", null)).toContain(
      "сейчас недоступен",
    );
  });

  it("ignores an unknown status value instead of rendering it", () => {
    expect(oauthStatusMessage("javascript:alert(1)", null)).toBeNull();
  });
});
