import { describe, expect, it } from "vitest";

import {
  LANDING_DESCRIPTION,
  LANDING_TITLE,
  landingMeta,
} from "../../app/lib/landing/meta";

function contentOf(
  tags: ReturnType<typeof landingMeta>,
  key: "name" | "property",
  value: string,
): string | undefined {
  const match = tags.find(
    (tag) => key in tag && tag[key as keyof typeof tag] === value,
  );

  return match && "content" in match ? match.content : undefined;
}

describe("landing meta", () => {
  it("names the product and the document in the title", () => {
    expect(LANDING_TITLE).toContain("Смета");
    expect(LANDING_TITLE).toContain("КП");
  });

  it("does not promise approval on the free tier", () => {
    expect(LANDING_DESCRIPTION).toContain("на «Про»");
  });

  it("describes the product for search engines", () => {
    const tags = landingMeta();

    expect(tags).toContainEqual({ title: LANDING_TITLE });
    expect(contentOf(tags, "name", "description")).toBe(LANDING_DESCRIPTION);
    expect(LANDING_DESCRIPTION).toContain("Демо без регистрации");
    expect(LANDING_DESCRIPTION).toContain("три сметы");
  });

  it("carries Open Graph tags for the landing", () => {
    const tags = landingMeta({ url: "https://smeta.example/" });

    expect(contentOf(tags, "property", "og:type")).toBe("website");
    expect(contentOf(tags, "property", "og:title")).toBe(LANDING_TITLE);
    expect(contentOf(tags, "property", "og:description")).toBe(
      LANDING_DESCRIPTION,
    );
    expect(contentOf(tags, "property", "og:url")).toBe(
      "https://smeta.example/",
    );
    expect(contentOf(tags, "property", "og:locale")).toBe("ru_RU");
    expect(contentOf(tags, "property", "og:image")).toBe(
      "https://smeta.example/icons/icon-512.png",
    );
    expect(contentOf(tags, "name", "twitter:card")).toBe("summary");
  });

  it("omits absolute URLs when the request origin is unknown", () => {
    const tags = landingMeta();

    expect(
      tags.some((tag) => "property" in tag && tag.property === "og:url"),
    ).toBe(false);
    expect(
      tags.some((tag) => "property" in tag && tag.property === "og:image"),
    ).toBe(false);
    expect(contentOf(tags, "name", "twitter:card")).toBe("summary");
  });
});
