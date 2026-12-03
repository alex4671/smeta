import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  API_SCOPES,
  apiScopeLabel,
  formatApiScopes,
  hasApiScope,
  isApiScope,
  maskApiKey,
  normalizeApiScopes,
  parseApiScopes,
} from "../../app/lib/integrations/api-key";
import { decodeCursor, encodeCursor } from "../../app/lib/integrations/cursor";
import {
  CSV_BOM,
  buildEstimateCsv,
  csvCell,
} from "../../app/lib/integrations/csv";
import {
  generateApiKey,
  generateWebhookSecret,
  hashApiKey,
  signWebhookBody,
  verifyWebhookSignature,
} from "../../app/lib/integrations/secrets.server";
import {
  endpointSubscribes,
  formatWebhookEvents,
  isWebhookDeliveryDue,
  nextWebhookAttemptAt,
  normalizeWebhookEvents,
  parseWebhookEvents,
  webhookDeliverySucceeded,
  webhookSignatureHeader,
  webhookSignedContent,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RETRY_DELAYS_SECONDS,
} from "../../app/lib/integrations/webhook";
import {
  isPrivateWebhookHost,
  parseWebhookUrl,
} from "../../app/lib/integrations/webhook-url";
import {
  parseCreateClientBody,
  parseCreateEstimateBody,
  parseCreateObjectBody,
  parseUpdateEstimateBody,
} from "../../app/lib/integrations/api-inputs";

describe("api keys", () => {
  it("generates an opaque key and stores only a stable hash", () => {
    const key = generateApiKey();

    expect(key.startsWith("smeta_sk_")).toBe(true);
    expect(key.length).toBeGreaterThan(40);
    expect(hashApiKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(key)).toBe(hashApiKey(key));
    expect(hashApiKey(key)).not.toBe(key);
    expect(hashApiKey(key + "x")).not.toBe(hashApiKey(key));
  });

  it("masks the secret middle but keeps enough to recognise the key", () => {
    const key = "smeta_sk_" + randomBytes(32).toString("base64url");
    const masked = maskApiKey(key);

    expect(masked.startsWith("smeta_sk_")).toBe(true);
    expect(masked).toContain("…");
    expect(masked.length).toBeLessThan(key.length);
    expect(masked.endsWith(key.slice(-4))).toBe(true);
  });

  it("normalises scopes to the catalogue and refuses unknown grants", () => {
    expect(
      normalizeApiScopes([
        "objects:write",
        "bogus",
        "estimates:read",
        "estimates:read",
      ]),
    ).toEqual(["estimates:read", "objects:write"]);
    expect(parseApiScopes("clients:read,estimates:write")).toEqual([
      "estimates:write",
      "clients:read",
    ]);
    expect(formatApiScopes(["clients:write", "clients:write"])).toBe(
      "clients:write",
    );
    expect(hasApiScope(["estimates:read"], "estimates:read")).toBe(true);
    expect(hasApiScope(["estimates:read"], "estimates:write")).toBe(false);
    expect(isApiScope("estimates:write")).toBe(true);
    expect(isApiScope("estimates:delete")).toBe(false);

    for (const scope of API_SCOPES) {
      expect(apiScopeLabel(scope).length).toBeGreaterThan(0);
    }
  });
});

describe("webhook secret and signature", () => {
  it("generates a prefixed secret and a deterministic HMAC", () => {
    const secret = generateWebhookSecret();
    const at = 1_800_000_000;
    const body = JSON.stringify({ hello: "мир" });
    const first = signWebhookBody(secret, at, body);

    expect(secret.startsWith("whsec_")).toBe(true);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(signWebhookBody(secret, at, body)).toBe(first);
    expect(signWebhookBody(secret, at + 1, body)).not.toBe(first);
    expect(signWebhookBody(secret + "x", at, body)).not.toBe(first);
    expect(verifyWebhookSignature(secret, at, body, first)).toBe(true);
    expect(verifyWebhookSignature(secret, at, body + " ", first)).toBe(false);
  });

  it("builds the documented signature header and signed content", () => {
    expect(webhookSignedContent(1_800_000_000, "{}")).toBe("1800000000.{}");
    expect(webhookSignatureHeader(1_800_000_000, "abc")).toBe(
      "t=1800000000,v1=abc",
    );
  });
});

describe("webhook retry policy", () => {
  it("uses the ladder and stops after the attempt budget", () => {
    const now = new Date("2026-12-03T12:00:00.000Z");

    expect(WEBHOOK_RETRY_DELAYS_SECONDS).toHaveLength(5);
    expect(nextWebhookAttemptAt(1, now)?.toISOString()).toBe(
      "2026-12-03T12:01:00.000Z",
    );
    expect(nextWebhookAttemptAt(2, now)?.getTime()).toBe(
      now.getTime() + 300_000,
    );
    expect(nextWebhookAttemptAt(WEBHOOK_MAX_ATTEMPTS, now)).toBeNull();
  });

  it("treats only 2xx as success and honours the lease", () => {
    expect(webhookDeliverySucceeded(200)).toBe(true);
    expect(webhookDeliverySucceeded(204)).toBe(true);
    expect(webhookDeliverySucceeded(301)).toBe(false);
    expect(webhookDeliverySucceeded(500)).toBe(false);
    expect(webhookDeliverySucceeded(null)).toBe(false);

    const now = new Date("2026-12-03T12:00:00.000Z");

    expect(
      isWebhookDeliveryDue("pending", new Date(now.getTime() - 1), null, now),
    ).toBe(true);
    expect(
      isWebhookDeliveryDue("pending", new Date(now.getTime() + 1), null, now),
    ).toBe(false);
    expect(
      isWebhookDeliveryDue("claimed", null, new Date(now.getTime() - 1), now),
    ).toBe(true);
  });
});

describe("webhook subscriptions", () => {
  it("parses all, a subset and an empty row", () => {
    expect(parseWebhookEvents("*")).toBe("*");
    expect(parseWebhookEvents("")).toBe("*");
    expect(
      normalizeWebhookEvents(["estimate.created", "estimate.approved"]),
    ).toEqual(["estimate.created", "estimate.approved"]);
    expect(formatWebhookEvents("*")).toBe("*");
    expect(formatWebhookEvents(["estimate.created", "estimate.approved"])).toBe(
      "estimate.created,estimate.approved",
    );
    expect(endpointSubscribes("*", "estimate.viewed")).toBe(true);
    expect(endpointSubscribes("estimate.approved", "estimate.approved")).toBe(
      true,
    );
    expect(endpointSubscribes("estimate.approved", "estimate.viewed")).toBe(
      false,
    );
  });
});

describe("cursors", () => {
  it("round-trips a timestamp and id and rejects junk", () => {
    const cursor = { at: 1_796_000_000_000, id: "estimate-1" };

    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    expect(decodeCursor("not-base64!")).toBeNull();
    expect(decodeCursor(Buffer.from("[]").toString("base64url"))).toBeNull();
    expect(
      decodeCursor(Buffer.from(JSON.stringify([1, "x"])).toString("base64url")),
    ).toEqual({ at: 1, id: "x" });
  });
});

describe("csv", () => {
  it("quotes separators, quotes and line breaks", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(" line ")).toBe('" line "');
    expect(csvCell(null)).toBe("");
  });

  it("builds a Sheets-friendly document with a BOM and ruble amounts", () => {
    const csv = buildEstimateCsv([
      {
        id: "estimate-1",
        title: "Ремонт, кухня",
        number: "12/2026",
        status: "approved",
        clientName: "Мария",
        objectName: null,
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
        totalMinor: 120_000_50,
      },
    ]);

    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv).toContain(
      "id,title,number,status,client,object,created_at,total_rub",
    );
    expect(csv).toContain('"Ремонт, кухня"');
    expect(csv).toContain("120000.50");
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

describe("webhook url", () => {
  it("accepts a public https url and refuses private or unsafe ones", () => {
    expect(parseWebhookUrl("https://example.com/hooks/smeta")).toEqual({
      ok: true,
      url: "https://example.com/hooks/smeta",
    });
    expect(parseWebhookUrl("http://example.com/hooks").ok).toBe(false);
    expect(parseWebhookUrl("https://user:pass@example.com").ok).toBe(false);
    expect(parseWebhookUrl("https://example.com/#frag").ok).toBe(false);
    expect(parseWebhookUrl("https://localhost/hook").ok).toBe(false);
    expect(parseWebhookUrl("https://127.0.0.1/hook").ok).toBe(false);
    expect(parseWebhookUrl("https://192.168.1.10/hook").ok).toBe(false);
    expect(parseWebhookUrl("not a url").ok).toBe(false);

    expect(isPrivateWebhookHost("10.0.0.1")).toBe(true);
    expect(isPrivateWebhookHost("example.com")).toBe(false);
  });
});

describe("api request validation", () => {
  it("parses a create-estimate body with sections and lines", () => {
    const parsed = parseCreateEstimateBody({
      title: "Кухня",
      clientName: "Мария",
      sections: [
        {
          title: "Работы",
          items: [
            {
              name: "Плитка",
              unit: "м²",
              quantityMilli: 12_500,
              unitPriceMinor: 100_000,
            },
          ],
        },
      ],
    });

    if (!parsed.ok) throw new Error(parsed.error);

    expect(parsed.value.title).toBe("Кухня");
    expect(parsed.value.sections[0]?.items[0]).toMatchObject({
      quantityMilli: 12_500,
      unitPriceMinor: 100_000,
    });
  });

  it("rejects a bad quantity, a missing title and an empty patch", () => {
    expect(
      parseCreateEstimateBody({
        title: "x",
        sections: [
          {
            items: [
              { name: "a", unit: "шт.", quantityMilli: 1.5, unitPriceMinor: 1 },
            ],
          },
        ],
      }).ok,
    ).toBe(false);
    expect(parseCreateEstimateBody({}).ok).toBe(false);
    expect(parseUpdateEstimateBody({}).ok).toBe(false);
    expect(parseUpdateEstimateBody({ title: "ok" }).ok).toBe(true);
    expect(parseCreateClientBody({ name: "Мария" }).ok).toBe(true);
    expect(parseCreateClientBody({ name: "" }).ok).toBe(false);
    expect(parseCreateObjectBody({ name: "Кухня" }).ok).toBe(true);
  });
});
