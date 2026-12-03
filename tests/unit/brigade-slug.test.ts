import { describe, expect, it } from "vitest";

import {
  isReservedSlug,
  normalizeSlugInput,
  RESERVED_SLUGS,
  slugifyName,
  validateSlug,
} from "../../app/lib/brigade/slug";

describe("brigade slug", () => {
  it("normalizes case and surrounding spaces before validating", () => {
    expect(normalizeSlugInput("  Remont-Kuhni  ")).toBe("remont-kuhni");
    expect(validateSlug("  Remont-Kuhni  ")).toEqual({
      ok: true,
      slug: "remont-kuhni",
    });
  });

  it("rejects empty, short, long and malformed addresses", () => {
    expect(validateSlug("")).toMatchObject({ ok: false });
    expect(validateSlug("ab")).toMatchObject({ ok: false });
    expect(validateSlug("a".repeat(41))).toMatchObject({ ok: false });
    expect(validateSlug("-remont")).toMatchObject({ ok: false });
    expect(validateSlug("remont-")).toMatchObject({ ok: false });
    expect(validateSlug("remont--kuhni")).toMatchObject({ ok: false });
    expect(validateSlug("ремонт")).toMatchObject({ ok: false });
    expect(validateSlug("remont_kuhni")).toMatchObject({ ok: false });
  });

  it("reserves application and infrastructure words in any case", () => {
    expect(RESERVED_SLUGS).toContain("api");
    expect(RESERVED_SLUGS).toContain("billing");
    expect(RESERVED_SLUGS).toContain("admin");
    expect(isReservedSlug("API")).toBe(true);
    expect(validateSlug("Billing")).toMatchObject({ ok: false });
  });

  it("builds a latin suggestion from a Russian crew name", () => {
    expect(slugifyName("Иван Петров")).toBe("ivan-petrov");
    expect(slugifyName("Ремонт квартир «Под ключ»")).toBe(
      "remont-kvartir-pod-klyuch",
    );
    expect(slugifyName("")).toBe("brigada");
    expect(slugifyName("AB")).toBe("brigada-ab");
  });

  it("makes the suggestion usable as a real slug", () => {
    for (const name of ["Иван Петров", "Ремонт квартир", "Ёж", "API"]) {
      expect(validateSlug(slugifyName(name)).ok).toBe(true);
    }
  });
});
