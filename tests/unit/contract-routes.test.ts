process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import {
  action as editorAction,
  loader as editorLoader,
} from "../../app/routes/_app.estimates.$id";
import { loader as ownerPdfLoader } from "../../app/routes/_app.estimates_.$id.contracts.$contractId.pdf";
import {
  action as shareAction,
  loader as shareLoader,
} from "../../app/routes/s.$token";
import { loader as publicPdfLoader } from "../../app/routes/s.$token_.contracts.$contractId.pdf";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import { pdfText } from "../e2e/pdf-text";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ContractsSchema = typeof import("../../app/lib/db/contracts-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Profile = typeof import("../../app/lib/profile/profile.server");
type Contracts = typeof import("../../app/lib/contracts/contract.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let contractsSchema: ContractsSchema;
let estimates: Estimates;
let share: Share;
let profile: Profile;
let contracts: Contracts;

const IP = "203.0.113.55";
const DAY = new Date("2026-12-03T10:00:00.000Z");

type RouteHandler = (args: unknown) => Promise<unknown>;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

function request(
  url: string,
  fields: Record<string, string> = {},
  options: { origin?: string | null; ip?: string; method?: string } = {},
): Request {
  const headers = new Headers({
    "x-forwarded-for": options.ip ?? IP,
    "user-agent": "Mozilla/5.0 Contract Test",
  });
  const origin =
    options.origin === undefined ? "http://localhost" : options.origin;

  if (origin !== null) headers.set("origin", origin);

  const method = options.method ?? "POST";

  return new Request(url, {
    method,
    headers,
    body: method === "POST" ? form(fields) : undefined,
  });
}

async function run(
  handler: unknown,
  args: Record<string, unknown>,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return { result: await (handler as RouteHandler)(args) };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedEstimate(userId = "user-a"): Promise<string> {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem(userId, estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });
  await estimates.updateEstimateMeta(userId, estimateId, {
    title: "Ремонт кухни",
    number: "12/2026",
    documentDate: DAY,
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: "+7 900 111-22-33",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: null,
  });

  return estimateId;
}

async function issueContract(estimateId: string) {
  const result = await contracts.createContract("user-a", estimateId, {
    now: DAY,
  });

  if (!result.ok) throw new Error("contract not created");

  return result.contract;
}

function validSignature(overrides: Record<string, string> = {}) {
  return {
    intent: "sign-contract",
    method: "click",
    name: "Мария Иванова",
    phone: "+7 900 222-33-44",
    email: "maria@example.com",
    consent: "yes",
    ...overrides,
  };
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  contractsSchema = await import("../../app/lib/db/contracts-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  share = await import("../../app/lib/estimates/share-token.server");
  profile = await import("../../app/lib/profile/profile.server");
  contracts = await import("../../app/lib/contracts/contract.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  resetRateLimits();
  await db.delete(contractsSchema.contractSignatureCode);
  await db.delete(contractsSchema.estimateContract);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedProPlan(db, "user-a");
  await seedUser("user-b");

  await profile.saveProfile("user-a", {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "brigada@example.com",
    address: "г. Москва",
    legalName: "ИП Иванов Иван Иванович",
    inn: "7701234567",
    ogrn: "321770000000001",
    bankName: "Т-Банк",
    bankAccount: "40802810000000000001",
    bankBik: "044525974",
    bankCorrAccount: "30101810145250000974",
    termsIncluded: "Работы и материалы по смете.",
    termsExcluded: null,
    termsDates: "30 рабочих дней.",
    termsPayment: "Аванс 50%, остаток после приёмки.",
    termsWarranty: "12 месяцев.",
    termsForceMajeure: null,
  });
});

describe("owner contract route", () => {
  it("forms a contract, lists it and serves its PDF", async () => {
    const estimateId = await seedEstimate();
    const created = await run(editorAction, {
      request: request("http://localhost/estimates/" + estimateId, {
        intent: "create-contract",
      }),
      params: { id: estimateId },
      context: {},
    });

    expect(created.thrown).toBeUndefined();
    expect(String(dataOf(created.result).ok)).toMatch(
      /^Договор ДГ-\d{4}-0001 сформирован\.$/,
    );

    const loaded = (await run(editorLoader, {
      request: request(
        "http://localhost/estimates/" + estimateId,
        {},
        { method: "GET" },
      ),
      params: { id: estimateId },
      context: {},
    })) as {
      result: {
        contracts: Array<{
          id: string;
          number: string;
          status: string;
          hash: string;
          hashShort: string;
          amountLabel: string;
        }>;
      };
    };
    const list = (loaded.result as Record<string, unknown>).contracts as Array<{
      id: string;
      number: string;
      status: string;
      hash: string;
      hashShort: string;
      amountLabel: string;
    }>;

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      number: expect.stringMatching(/^ДГ-\d{4}-0001$/),
      status: "issued",
      amountLabel: "10 000 ₽",
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(list[0]?.hashShort).toHaveLength(17);

    const contractId = list[0]!.id;
    const pdf = (await run(ownerPdfLoader, {
      request: request(
        "http://localhost/estimates/" +
          estimateId +
          "/contracts/" +
          contractId +
          "/pdf",
        {},
        { method: "GET" },
      ),
      params: { id: estimateId, contractId },
      context: {},
    })) as { result: Response };
    const body = Buffer.from(await (pdf.result as Response).arrayBuffer());
    const text = await pdfText(body);

    expect((pdf.result as Response).status).toBe(200);
    expect((pdf.result as Response).headers.get("content-type")).toContain(
      "application/pdf",
    );
    expect((pdf.result as Response).headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(text).toContain("Договор подряда");
    expect(text).toContain("ДГ-");
    expect(text).toContain("Иван Петров");
    expect(text).toContain("ИП Иванов Иван Иванович");
    // The exact value is asserted through the PDF view model; the text
    // extractor mangles ligatures such as "ff", which a hex hash can contain.
    expect(text).toContain("Отпечаток документа (SHA-256)");
  });

  it("terminates a contract from the editor and keeps the signed evidence", async () => {
    const estimateId = await seedEstimate();
    const contract = await issueContract(estimateId);

    await run(shareAction, {
      request: request(
        "http://localhost/s/" + (await activeToken(estimateId)),
        {
          ...validSignature(),
        },
      ),
      params: { token: await activeToken(estimateId) },
      context: {},
    });

    const terminated = await run(editorAction, {
      request: request("http://localhost/estimates/" + estimateId, {
        intent: "terminate-contract",
        contractId: contract.id,
        reason: "Заказчик передумал",
      }),
      params: { id: estimateId },
      context: {},
    });

    expect(dataOf(terminated.result).ok).toBe("Договор расторгнут.");

    const loaded = (await run(editorLoader, {
      request: request(
        "http://localhost/estimates/" + estimateId,
        {},
        { method: "GET" },
      ),
      params: { id: estimateId },
      context: {},
    })) as { result: Record<string, unknown> };
    const rows = loaded.result.contracts as Array<{
      status: string;
      termination: { reason: string } | null;
      signature: { name: string } | null;
    }>;

    expect(rows[0]).toMatchObject({
      status: "terminated",
      termination: { reason: "Заказчик передумал" },
      signature: { name: "Мария Иванова" },
    });
  });
});

async function activeToken(estimateId: string): Promise<string> {
  const active = await share.getActiveShareLink(estimateId);

  if (!active?.token) throw new Error("share link missing");

  return active.token;
}

describe("public contract route", () => {
  it("shows the contract, signs by click and serves the signed PDF", async () => {
    const estimateId = await seedEstimate();
    const contract = await issueContract(estimateId);
    const token = await activeToken(estimateId);
    const page = (await run(shareLoader, {
      request: request("http://localhost/s/" + token, {}, { method: "GET" }),
      params: { token },
      context: {},
    })) as {
      result: {
        contract: {
          status: string;
          hash: string;
          canSign: boolean;
          emailAvailable: boolean;
          clientName: string | null;
        } | null;
      };
    };

    expect(page.result.contract).toMatchObject({
      status: "issued",
      hash: contract.contentHash,
      canSign: true,
      emailAvailable: false,
      clientName: "Иван Петров",
    });

    const signed = await run(shareAction, {
      request: request("http://localhost/s/" + token, validSignature()),
      params: { token },
      context: {},
    });

    expect(dataOf(signed.result)).toEqual({ ok: "Договор подписан." });

    const after = (await run(shareLoader, {
      request: request("http://localhost/s/" + token, {}, { method: "GET" }),
      params: { token },
      context: {},
    })) as {
      result: {
        contract: {
          status: string;
          canSign: boolean;
          signature: { name: string; methodLabel: string } | null;
        } | null;
      };
    };

    expect(after.result.contract).toMatchObject({
      status: "signed",
      canSign: false,
      signature: { name: "Мария Иванова", methodLabel: "Подтверждение кликом" },
    });

    const repeat = await run(shareAction, {
      request: request("http://localhost/s/" + token, validSignature()),
      params: { token },
      context: {},
    });

    expect(dataOf(repeat.result)).toEqual({ ok: "Договор уже подписан." });

    const pdf = (await run(publicPdfLoader, {
      request: request(
        "http://localhost/s/" + token + "/contracts/" + contract.id + "/pdf",
        {},
        { method: "GET" },
      ),
      params: { token, contractId: contract.id },
      context: {},
    })) as { result: Response };
    const text = await pdfText(
      Buffer.from(await (pdf.result as Response).arrayBuffer()),
    );

    expect((pdf.result as Response).status).toBe(200);
    expect((pdf.result as Response).headers.get("cache-control")).toBe(
      "no-store",
    );
    expect(text).toContain("Договор подряда");
    expect(text).toContain("Подписан простой электронной подписью");
    // The exact value is asserted through the PDF view model; the extractor
    // mangles ligatures such as "ff" in a hex hash.
    expect(text).toContain("SHA-256 документа");
    expect(text).toContain("Договор и смета онлайн");
    expect(text).toContain("/s/");
  });

  it("honestly refuses an email code when the mailer is not configured", async () => {
    const estimateId = await seedEstimate();
    await issueContract(estimateId);
    const token = await activeToken(estimateId);
    const response = await run(shareAction, {
      request: request("http://localhost/s/" + token, {
        intent: "contract-code",
        email: "maria@example.com",
      }),
      params: { token },
      context: {},
    });

    expect(statusOf(response.result)).toBe(409);
    expect(String(dataOf(response.result).error)).toContain(
      "Почтовый канал не настроен",
    );
  });

  it("signs with a seeded code and refuses a wrong one", async () => {
    const estimateId = await seedEstimate();
    const contract = await issueContract(estimateId);
    const token = await activeToken(estimateId);
    let code = "";
    const issued = await contracts.requestContractSignatureCode(
      {
        userId: "user-a",
        estimateId,
        contractId: contract.id,
        email: "maria@example.com",
      },
      {
        now: new Date(),
        deliver: async (input) => {
          code = input.code;
        },
      },
    );

    expect(issued).toMatchObject({ ok: true });

    const wrong = await run(shareAction, {
      request: request("http://localhost/s/" + token, {
        ...validSignature({ method: "otp", code: "000000" }),
      }),
      params: { token },
      context: {},
    });

    expect(statusOf(wrong.result)).toBe(400);
    expect(String(dataOf(wrong.result).error)).toContain("Код не подошёл");

    const signed = await run(shareAction, {
      request: request("http://localhost/s/" + token, {
        ...validSignature({ method: "otp", code }),
      }),
      params: { token },
      context: {},
    });

    expect(dataOf(signed.result)).toEqual({ ok: "Договор подписан." });
  });

  it("refuses a cross-site post and a foreign contract PDF", async () => {
    const estimateId = await seedEstimate();
    const contract = await issueContract(estimateId);
    const token = await activeToken(estimateId);
    const crossSite = await run(shareAction, {
      request: request("http://localhost/s/" + token, validSignature(), {
        origin: "https://evil.example",
      }),
      params: { token },
      context: {},
    });

    expect((crossSite.result as Response).status).toBe(403);

    const foreignEstimate = await seedEstimate();
    const foreign = await issueContract(foreignEstimate);
    const pdf = await run(publicPdfLoader, {
      request: request(
        "http://localhost/s/" + token + "/contracts/" + foreign.id + "/pdf",
        {},
        { method: "GET" },
      ),
      params: { token, contractId: foreign.id },
      context: {},
    });

    expect(pdf.thrown?.status).toBe(404);
    expect(contract.id).not.toBe(foreign.id);
  });

  it("closes the page and the PDF after the link is revoked", async () => {
    const estimateId = await seedEstimate();
    const contract = await issueContract(estimateId);
    const token = await activeToken(estimateId);

    await share.revokeShareLink("user-a", estimateId);

    expect(
      (
        await run(shareAction, {
          request: request("http://localhost/s/" + token, validSignature()),
          params: { token },
          context: {},
        })
      ).thrown?.status,
    ).toBe(404);

    expect(
      (
        await run(publicPdfLoader, {
          request: request(
            "http://localhost/s/" +
              token +
              "/contracts/" +
              contract.id +
              "/pdf",
            {},
            { method: "GET" },
          ),
          params: { token, contractId: contract.id },
          context: {},
        })
      ).thrown?.status,
    ).toBe(404);
  });

  it("shows a terminated contract and refuses to sign it", async () => {
    const estimateId = await seedEstimate();
    const contract = await issueContract(estimateId);
    const token = await activeToken(estimateId);

    await contracts.terminateContract({
      userId: "user-a",
      estimateId,
      contractId: contract.id,
      reason: "Передумали",
      now: DAY,
    });

    const page = (await run(shareLoader, {
      request: request("http://localhost/s/" + token, {}, { method: "GET" }),
      params: { token },
      context: {},
    })) as {
      result: {
        contract: {
          status: string;
          canSign: boolean;
          termination: { reason: string } | null;
        } | null;
      };
    };

    expect(page.result.contract).toMatchObject({
      status: "terminated",
      canSign: false,
      termination: { reason: "Передумали" },
    });

    const refused = await run(shareAction, {
      request: request("http://localhost/s/" + token, validSignature()),
      params: { token },
      context: {},
    });

    expect(statusOf(refused.result)).toBe(409);
  });
});
