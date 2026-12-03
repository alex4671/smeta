import { describe, expect, it, vi } from "vitest";

import {
  createLocalProvider,
  localDraft,
} from "../../app/lib/ai/local-provider";
import { createDeepSeekProvider } from "../../app/lib/ai/deepseek-provider";
import {
  mapDraftResponse,
  parseDraftResponse,
  type AiPriceItem,
} from "../../app/lib/ai/provider";
import { aiProviderFromEnv } from "../../app/lib/ai/provider.server";

const FIXTURE: AiPriceItem[] = [
  {
    id: "p-shpaklevka",
    kind: "work",
    name: "Шпаклёвка стен",
    unit: "м²",
    priceMinor: 30_000,
    costMinor: 12_000,
    category: "Отделка",
    favorite: false,
  },
  {
    id: "p-pokraska",
    kind: "work",
    name: "Покраска стен",
    unit: "м²",
    priceMinor: 25_000,
    costMinor: 9_000,
    category: "Отделка",
    favorite: false,
  },
  {
    id: "p-plitka",
    kind: "work",
    name: "Укладка плитки",
    unit: "м²",
    priceMinor: 150_000,
    costMinor: 70_000,
    category: "Плитка",
    favorite: false,
  },
  {
    id: "p-keramogranit",
    kind: "material",
    name: "Керамогранит",
    unit: "м²",
    priceMinor: 90_000,
    costMinor: 50_000,
    category: "Плитка",
    favorite: false,
  },
  {
    id: "p-rozetki",
    kind: "work",
    name: "Монтаж розеток",
    unit: "шт.",
    priceMinor: 50_000,
    costMinor: 20_000,
    category: "Электрика",
    favorite: false,
  },
  {
    id: "p-svetilniki",
    kind: "work",
    name: "Монтаж светильников",
    unit: "шт.",
    priceMinor: 70_000,
    costMinor: 30_000,
    category: "Электрика",
    favorite: false,
  },
  {
    id: "p-demontazh",
    kind: "work",
    name: "Демонтаж обоев",
    unit: "м²",
    priceMinor: 12_000,
    costMinor: 5_000,
    category: "Демонтаж",
    favorite: false,
  },
  {
    id: "p-oboi",
    kind: "work",
    name: "Поклейка обоев",
    unit: "м²",
    priceMinor: 40_000,
    costMinor: 15_000,
    category: "Отделка",
    favorite: false,
  },
  {
    id: "p-shtukaturka",
    kind: "work",
    name: "Штукатурка стен",
    unit: "м²",
    priceMinor: 60_000,
    costMinor: 25_000,
    category: "Отделка",
    favorite: false,
  },
];

const DESCRIPTION =
  "Ремонт квартиры 60 м²: демонтаж обоев 60 м², штукатурка стен 60 м², " +
  "шпаклёвка стен 60 м², покраска стен 60 м², укладка плитки 12 м², " +
  "керамогранит 12 м², монтаж розеток 8 шт., монтаж светильников 6 шт., " +
  "поклейка обоев 30 м². Установка двери 2 шт.";

const EXPECTED_MATCHED = [
  "Демонтаж обоев",
  "Штукатурка стен",
  "Шпаклёвка стен",
  "Покраска стен",
  "Укладка плитки",
  "Керамогранит",
  "Монтаж розеток",
  "Монтаж светильников",
  "Поклейка обоев",
];

const CONFIG = {
  baseUrl: "https://llm.example/v1",
  apiKey: "secret",
  model: "test-model",
  requestTimeoutMs: 5_000,
  inputPriceMicrosPerMillion: 15_000_000,
  outputPriceMicrosPerMillion: 60_000_000,
};

describe("local AI provider", () => {
  it("asks two or three clarifying questions before drafting", () => {
    const draft = localDraft({
      description: DESCRIPTION,
      answers: "",
      priceItems: FIXTURE,
    });

    expect(draft.questions.length).toBeGreaterThanOrEqual(2);
    expect(draft.questions.length).toBeLessThanOrEqual(3);
  });

  it("maps at least 70% of the fixture lines to the owner's price list", () => {
    const draft = localDraft({
      description: DESCRIPTION,
      answers: "Площадь 60 м², стены и пол.",
      priceItems: FIXTURE,
    });
    const matchedNames = draft.lines
      .filter((line) => line.priceItemId !== null)
      .map((line) => line.name);

    for (const name of EXPECTED_MATCHED) {
      expect(matchedNames).toContain(name);
    }

    const relevant = matchedNames.filter((name) =>
      EXPECTED_MATCHED.includes(name),
    ).length;
    const ratio = relevant / EXPECTED_MATCHED.length;

    expect(ratio).toBeGreaterThanOrEqual(0.7);

    // Prices come only from the catalogue: no model or heuristic price.
    for (const line of draft.lines) {
      if (line.priceItemId === null) continue;

      const item = FIXTURE.find((entry) => entry.id === line.priceItemId);
      expect(item).toBeDefined();
      expect(line.name).toBe(item?.name);
      expect(line.unit).toBe(item?.unit);
    }
  });

  it("proposes an unknown line without a price", () => {
    const draft = localDraft({
      description: DESCRIPTION,
      answers: "Площадь 60 м².",
      priceItems: FIXTURE,
    });
    const proposed = draft.lines.filter((line) => line.priceItemId === null);

    expect(proposed).toMatchObject([
      { name: "Установка двери", unit: "шт.", quantityMilli: 2_000 },
    ]);
  });
});

describe("draft mapping", () => {
  it("takes names and prices from the catalogue and leaves unknown prices null", () => {
    const mapped = mapDraftResponse(
      {
        title: "Ремонт",
        questions: [],
        lines: [
          {
            priceItemId: "p-shpaklevka",
            kind: "work",
            name: "Выдуманное название",
            unit: "м",
            quantityMilli: 20_000,
            section: "Отделка",
          },
          {
            priceItemId: null,
            kind: "material",
            name: "Новая позиция",
            unit: "шт.",
            quantityMilli: 1_000,
            section: "Материалы",
          },
          {
            priceItemId: "p-foreign",
            kind: "work",
            name: "Чужая позиция",
            unit: "м²",
            quantityMilli: 1_000,
            section: "Работы",
          },
        ],
        usage: { inputTokens: 100, outputTokens: 50 },
      },
      FIXTURE,
    );

    expect(mapped.lines).toHaveLength(2);
    expect(mapped.lines[0]).toMatchObject({
      priceItemId: "p-shpaklevka",
      name: "Шпаклёвка стен",
      unit: "м²",
      priceMinor: 30_000,
      source: "price_list",
    });
    expect(mapped.lines[1]).toMatchObject({
      priceItemId: null,
      name: "Новая позиция",
      priceMinor: null,
      source: "proposed",
    });
  });

  it("rejects malformed provider JSON", () => {
    expect(() => parseDraftResponse({ lines: "нет" })).toThrow(
      /invalid|expected/i,
    );
    expect(() =>
      parseDraftResponse({
        title: "x",
        questions: [],
        lines: [{ priceItemId: "p", quantityMilli: -1 }],
      }),
    ).toThrow(/invalid|expected|too small/i);
  });
});

describe("provider selection", () => {
  it("uses the deterministic local provider when no key is configured", () => {
    expect(aiProviderFromEnv({}).id).toBe("local");
  });

  it("uses the DeepSeek adapter when the key and model exist", () => {
    const provider = aiProviderFromEnv({
      DEEPSEEK_BASE_URL: "https://llm.example/v1",
      DEEPSEEK_API_KEY: "secret",
      DEEPSEEK_MODEL: "test-model",
    });

    expect(provider.id).toBe("deepseek");
    expect(provider.model).toBe("test-model");
  });

  it("sends a JSON-only request and parses the answer", async () => {
    const fetchImpl = vi.fn<() => Promise<Response>>(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "Ремонт",
                    questions: ["Какая площадь?"],
                    lines: [
                      {
                        priceItemId: "p-shpaklevka",
                        kind: "work",
                        name: "Шпаклёвка стен",
                        unit: "м²",
                        quantityMilli: 10_000,
                        section: "Отделка",
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 40 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const provider = createDeepSeekProvider(CONFIG, { fetchImpl });

    const draft = await provider.draftEstimate({
      description: DESCRIPTION,
      answers: "",
      priceItems: FIXTURE,
    });

    expect(draft.questions).toEqual(["Какая площадь?"]);
    expect(draft.usage).toEqual({ inputTokens: 120, outputTokens: 40 });
    expect(fetchImpl).toHaveBeenCalledOnce();

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://llm.example/v1/chat/completions");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer secret",
    );
    expect(String(init.body)).toContain('"model":"test-model"');
    expect(String(init.body)).toContain(
      '"response_format":{"type":"json_object"}',
    );
  });

  it("keeps the parse and audit seams available for later tickets", async () => {
    const provider = createLocalProvider();
    const parsed = await provider.parsePriceList({
      fileName: "price.csv",
      bytes: new Uint8Array(),
    });
    const audited = await provider.auditEstimate({ estimateId: "estimate-1" });

    expect(parsed.supported).toBe(false);
    expect(audited.supported).toBe(false);
  });
});
