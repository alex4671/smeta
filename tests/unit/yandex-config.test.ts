import { describe, expect, it } from "vitest";

import { readYandexConfig } from "../../app/lib/auth/yandex-config.server";

function env(values: Record<string, string>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

describe("readYandexConfig", () => {
  it("reads a complete pair and trims both values", () => {
    const config = readYandexConfig(
      env({ YANDEX_CLIENT_ID: " id ", YANDEX_CLIENT_SECRET: " secret " }),
    );

    expect(config.credentials).toEqual({
      clientId: "id",
      clientSecret: "secret",
    });
    expect(config.halfConfigured).toBe(false);
  });

  it("reports a half-configured pair as unusable", () => {
    expect(readYandexConfig(env({ YANDEX_CLIENT_ID: "id" }))).toEqual({
      credentials: null,
      halfConfigured: true,
    });
    expect(readYandexConfig(env({ YANDEX_CLIENT_SECRET: "secret" }))).toEqual({
      credentials: null,
      halfConfigured: true,
    });
  });

  it("treats missing or blank values as not configured", () => {
    expect(readYandexConfig(env({}))).toEqual({
      credentials: null,
      halfConfigured: false,
    });
    expect(
      readYandexConfig(
        env({ YANDEX_CLIENT_ID: "  ", YANDEX_CLIENT_SECRET: "  " }),
      ),
    ).toEqual({ credentials: null, halfConfigured: false });
  });
});
