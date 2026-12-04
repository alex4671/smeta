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
import { loader as invoicePdfLoader } from "../../app/routes/_app.estimates_.$id.invoices.$invoiceId.pdf";
import { pdfText } from "../e2e/pdf-text";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type InvoicesSchema = typeof import("../../app/lib/db/invoices-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Invoices = typeof import("../../app/lib/invoices/invoices.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let invoicesSchema: InvoicesSchema;
let estimates: Estimates;
let invoices: Invoices;
let share: Share;
let profile: Profile;

type RouteHandler = (args: unknown) => Promise<unknown>;

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

async function runEditor(
  fields: Record<string, string>,
  estimateId: string,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    return {
      result: await (editorAction as unknown as RouteHandler)({
        request: new Request("http://localhost/estimates/" + estimateId, {
          method: "POST",
          body: form(fields),
        }),
        params: { id: estimateId },
        context: {},
      }),
    };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

async function loadEditor(
  estimateId: string,
): Promise<Record<string, unknown>> {
  return (await (editorLoader as unknown as RouteHandler)({
    request: new Request("http://localhost/estimates/" + estimateId),
    params: { id: estimateId },
    context: {},
  })) as Record<string, unknown>;
}

async function getInvoicePdf(
  estimateId: string,
  invoiceId: string,
): Promise<Response> {
  return (await (invoicePdfLoader as unknown as RouteHandler)({
    request: new Request(
      "http://localhost/estimates/" +
        estimateId +
        "/invoices/" +
        invoiceId +
        "/pdf",
    ),
    params: { id: estimateId, invoiceId },
    context: {},
  })) as Response;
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

async function seedEstimate(userId = "user-a") {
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
    documentDate: day("2026-12-01"),
    validUntil: null,
    clientName: "Иван Петров",
    clientPhone: "+7 900 111-22-33",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: null,
  });

  return estimateId;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  invoicesSchema = await import("../../app/lib/db/invoices-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  invoices = await import("../../app/lib/invoices/invoices.server");
  share = await import("../../app/lib/estimates/share-token.server");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(invoicesSchema.invoice);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.shareLink);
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
    termsIncluded: null,
    termsExcluded: null,
    termsDates: null,
    termsPayment: null,
    termsWarranty: null,
    termsForceMajeure: null,
  });
});

describe("invoice editor route", () => {
  it("issues, lists and downloads an invoice with a living QR", async () => {
    const estimateId = await seedEstimate();
    const issued = await runEditor(
      {
        intent: "issue-invoice",
        documentDate: "2026-12-03",
        purpose: "Оплата ремонта",
      },
      estimateId,
    );

    expect(issued.thrown).toBeUndefined();
    expect(String(dataOf(issued.result).ok)).toContain("СЧ-2026-0001");

    const loaded = await loadEditor(estimateId);
    const list = loaded.invoices as Array<{
      id: string;
      number: string;
      amountLabel: string;
      purpose: string;
      status: string;
      pdfHref: string;
    }>;

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      number: "СЧ-2026-0001",
      amountLabel: "10 000 ₽",
      purpose: "Оплата ремонта",
      status: "issued",
    });

    const response = await getInvoicePdf(estimateId, list[0]!.id);
    const body = Buffer.from(await response.arrayBuffer());
    const text = await pdfText(body);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toContain(
      "filename*=UTF-8''",
    );
    expect(text).toContain("Счёт на оплату");
    expect(text).toContain("СЧ-2026-0001");
    expect(text).toContain("Оплата ремонта");
    expect(text).toContain("10 000");
    expect(text).toContain("ИП Иванов Иван Иванович");
    expect(text).toContain("7701234567");
    expect(text).toContain("40802810000000000001");
    expect(text).toContain("Оплата переводом");
    expect(text).toContain("QR ведёт на страницу сметы");
    expect(text).toContain("оплатить этап картой или через СБП");
    expect(text).toContain("Иван Петров");

    const active = await share.getActiveShareLink(estimateId);
    const qrPath = text.match(
      /\/s\/v2\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{23}/,
    )?.[0];

    expect(active?.token).toBeTruthy();
    expect(qrPath).toBe("/s/" + active?.token);
  });

  it("cancels an issued invoice and the PDF says so", async () => {
    const estimateId = await seedEstimate();
    const issued = await runEditor(
      { intent: "issue-invoice", documentDate: "2026-12-03" },
      estimateId,
    );

    expect(issued.thrown).toBeUndefined();

    const list = (await loadEditor(estimateId)).invoices as Array<{
      id: string;
    }>;
    const canceled = await runEditor(
      { intent: "cancel-invoice", invoiceId: list[0]!.id },
      estimateId,
    );

    expect(canceled.thrown).toBeUndefined();
    expect(dataOf(canceled.result).ok).toBe("Счёт отменён.");

    const after = (await loadEditor(estimateId)).invoices as Array<{
      status: string;
      statusLabel: string;
    }>;

    expect(after[0]).toMatchObject({
      status: "canceled",
      statusLabel: "Отменён",
    });

    const text = await pdfText(
      Buffer.from(
        await (await getInvoicePdf(estimateId, list[0]!.id)).arrayBuffer(),
      ),
    );

    expect(text).toContain("Статус: Отменён");

    const again = await runEditor(
      { intent: "cancel-invoice", invoiceId: list[0]!.id },
      estimateId,
    );

    expect(statusOf(again.result)).toBe(400);
  });

  it("answers another user's estimate, invoice and PDF with 404", async () => {
    const foreign = await seedEstimate("user-b");
    const foreignInvoice = await invoices.issueInvoice("user-b", foreign, {
      revisionId: null,
      documentDate: day("2026-12-03"),
      purpose: null,
    });
    const foreignId = foreignInvoice.ok ? foreignInvoice.invoice.id : "";

    const issued = await runEditor(
      { intent: "issue-invoice", documentDate: "2026-12-03" },
      foreign,
    );

    expect(issued.thrown?.status).toBe(404);

    let pdfError: Response | undefined;

    try {
      await getInvoicePdf(foreign, foreignId);
    } catch (error) {
      if (error instanceof Response) pdfError = error;
      else throw error;
    }

    expect(pdfError?.status).toBe(404);
  });
});
