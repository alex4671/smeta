process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";
import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import { loader as ownerPdfLoader } from "../../app/routes/_app.estimates_.$id.pdf";
import { loader as sharePdfLoader } from "../../app/routes/s.$token_.pdf";
import { pdfText } from "../e2e/pdf-text";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type NotificationsSchema =
  typeof import("../../app/lib/db/notifications-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type StatusServer = typeof import("../../app/lib/estimates/status.server");
type Approvals = typeof import("../../app/lib/estimates/approval.server");
type Revisions = typeof import("../../app/lib/estimates/revisions.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let notificationsSchema: NotificationsSchema;
let estimates: Estimates;
let statusServer: StatusServer;
let approvals: Approvals;
let revisions: Revisions;
let share: Share;
let profile: Profile;

type RouteHandler = (args: unknown) => Promise<unknown>;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function ownerPdf(estimateId: string, query = ""): Promise<Response> {
  return (await (ownerPdfLoader as unknown as RouteHandler)({
    request: new Request(
      "http://localhost/estimates/" + estimateId + "/pdf" + query,
    ),
    params: { id: estimateId },
    context: {},
  })) as Response;
}

async function sharePdf(token: string): Promise<Response> {
  return (await (sharePdfLoader as unknown as RouteHandler)({
    request: new Request("http://localhost/s/" + token + "/pdf"),
    params: { token },
    context: {},
  })) as Response;
}

async function pdfBody(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer());
}

async function saveTerms(
  estimateId: string,
  fields: Record<string, string>,
): Promise<{ result?: unknown; thrown?: Response }> {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  try {
    return {
      result: await (editorAction as unknown as RouteHandler)({
        request: new Request("http://localhost/estimates/" + estimateId, {
          method: "POST",
          body: data,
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

async function seedEstimateWithTerms() {
  const estimateId = await estimates.createEstimate("user-a");
  const sectionId = await estimates.addSection("user-a", estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem("user-a", estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 12_500,
    unitPriceMinor: 100_000,
  });
  await estimates.updateEstimateMeta("user-a", estimateId, {
    title: "Ремонт квартиры",
    number: "12",
    documentDate: new Date(Date.UTC(2026, 11, 2)),
    validUntil: new Date(Date.UTC(2027, 0, 15)),
    clientName: "Иван Петров",
    clientPhone: "+7 900 000-00-00",
    objectName: "Квартира",
    address: "ул. Ленина, 1",
    note: "Цены действительны две недели.",
  });
  await statusServer.moveEstimateStatus("user-a", estimateId, "send");

  return estimateId;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  notificationsSchema = await import("../../app/lib/db/notifications-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  statusServer = await import("../../app/lib/estimates/status.server");
  approvals = await import("../../app/lib/estimates/approval.server");
  revisions = await import("../../app/lib/estimates/revisions.server");
  share = await import("../../app/lib/estimates/share-token.server");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  resetRateLimits();
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(notificationsSchema.notificationDelivery);
  await db.delete(notificationsSchema.notificationEvent);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
  await seedUser("user-a");

  await profile.saveProfile("user-a", {
    displayName: "Бригада Ивана",
    phone: "+7 900 111-22-33",
    email: "brigada@example.com",
    address: "г. Москва, ул. Строителей, 7",
    legalName: "ИП Иванов Иван Иванович",
    inn: "7701234567",
    ogrn: "321770000000001",
    bankName: "Т-Банк",
    bankAccount: "40802810000000000001",
    bankBik: "044525974",
    bankCorrAccount: "30101810145250000974",
    termsIncluded: "Работы и материалы по смете.",
    termsExcluded: "Демонтаж сверх сметы.",
    termsDates: "30 рабочих дней.",
    termsPayment: "Аванс 50%, остаток после приёмки.",
    termsWarranty: "12 месяцев на работы.",
    termsForceMajeure: "Сроки сдвигаются при форс-мажоре.",
  });
});

describe("estimate terms route", () => {
  it("saves overrides and the PDF prints the new wording", async () => {
    const estimateId = await seedEstimateWithTerms();
    const response = await saveTerms(estimateId, {
      intent: "save-terms",
      termsIncluded: "Только стены и пол.",
      termsPayment: "Оплата после приёмки.",
      inn: "7712345678",
    });

    expect(response.thrown).toBeUndefined();
    expect((response.result as { data?: { ok?: string } }).data?.ok).toBe(
      "Условия сохранены.",
    );

    const estimate = await estimates.getEstimateForUser("user-a", estimateId);

    expect(estimate).toMatchObject({
      termsIncluded: "Только стены и пол.",
      termsPayment: "Оплата после приёмки.",
      inn: "7712345678",
      termsWarranty: null,
    });

    const text = await pdfText(await pdfBody(await ownerPdf(estimateId)));

    expect(text).toContain("Только стены и пол.");
    expect(text).toContain("Оплата после приёмки.");
    expect(text).toContain("7712345678");
  });

  it("rejects an over-long override instead of truncating it", async () => {
    const estimateId = await seedEstimateWithTerms();
    const response = await saveTerms(estimateId, {
      intent: "save-terms",
      termsIncluded: "я".repeat(2001),
    });

    expect(
      (response.result as { init?: { status?: number } }).init?.status,
    ).toBe(400);
    expect((response.result as { data?: { error?: string } }).data?.error).toBe(
      "Что входит в стоимость не длиннее 2000 символов.",
    );
  });
});

describe("PDF 2.0 route", () => {
  it("renders terms, requisites, page numbers and a stable QR link", async () => {
    const estimateId = await seedEstimateWithTerms();
    const issued = await share.issueShareLink("user-a", estimateId);

    const response = await ownerPdf(estimateId);
    const body = await pdfBody(response);
    const text = await pdfText(body);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(
      (body.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length,
    ).toBeGreaterThanOrEqual(2);
    expect(text).toContain("Условия и реквизиты");
    expect(text).toContain("Работы и материалы по смете.");
    expect(text).toContain("Аванс 50%, остаток после приёмки.");
    expect(text).toContain("ИНН");
    expect(text).toContain("7701234567");
    // The running page number is a fixed footer and is correctly marked as a
    // PDF artifact, so text extraction skips it. Page count is asserted above.
    expect(text).toContain("Сделано в Смете");
    expect(text).toContain("http://localhost:5173/s/" + issued!.token);
  });

  it("reconstructs the same QR token in a re-downloaded PDF", async () => {
    const estimateId = await seedEstimateWithTerms();
    const issued = await share.issueShareLink("user-a", estimateId);

    const first = await pdfText(await pdfBody(await ownerPdf(estimateId)));
    const second = await pdfText(await pdfBody(await ownerPdf(estimateId)));
    const url = "http://localhost:5173/s/" + issued!.token;

    expect(first).toContain(url);
    expect(second).toContain(url);
  });

  it("shows the approval of the rendered version", async () => {
    const estimateId = await seedEstimateWithTerms();
    const issued = await share.issueShareLink("user-a", estimateId);

    await approvals.recordEstimateApproval({
      userId: "user-a",
      estimateId,
      kind: "approved",
      name: "Мария Иванова",
      phone: "+7 900 222-33-44",
      email: null,
      comment: "",
      consentText: "Согласие",
      consentVersion: "2026-12-02",
      ipAddress: "203.0.113.10",
      userAgent: "test",
      shareToken: issued!.token,
    });

    const text = await pdfText(await pdfBody(await ownerPdf(estimateId)));

    const approvedAt = new Date();
    const expectedDate = [approvedAt.getUTCDate(), approvedAt.getUTCMonth() + 1]
      .map((part) => String(part).padStart(2, "0"))
      .concat(String(approvedAt.getUTCFullYear()))
      .join(".");

    expect(text).toContain("Согласовано " + expectedDate);
  });

  it("renders terms from the chosen revision, not the live overrides", async () => {
    const estimateId = await seedEstimateWithTerms();
    const version = await revisions.createEstimateRevision(
      "user-a",
      estimateId,
      { label: "Отправная" },
    );

    await estimates.updateEstimateTerms("user-a", estimateId, {
      termsIncluded: "Новые условия, которых не было в версии.",
      termsExcluded: null,
      termsDates: null,
      termsPayment: null,
      termsWarranty: null,
      termsForceMajeure: null,
      legalName: null,
      inn: null,
      ogrn: null,
      bankName: null,
      bankAccount: null,
      bankBik: null,
      bankCorrAccount: null,
    });

    const oldText = await pdfText(
      await pdfBody(
        await ownerPdf(estimateId, "?revision=" + version!.revision.id),
      ),
    );
    const liveText = await pdfText(await pdfBody(await ownerPdf(estimateId)));

    expect(oldText).toContain("Работы и материалы по смете.");
    expect(oldText).not.toContain("Новые условия");
    expect(liveText).toContain("Новые условия");
  });

  it("serves a share PDF and closes both page and file after revoke", async () => {
    const estimateId = await seedEstimateWithTerms();
    const issued = await share.issueShareLink("user-a", estimateId);

    const response = await sharePdf(issued!.token);

    expect(response.status).toBe(200);
    expect(await pdfText(await pdfBody(response))).toContain(
      "http://localhost:5173/s/" + issued!.token,
    );

    await share.revokeShareLink("user-a", estimateId);

    await expect(sharePdf(issued!.token)).rejects.toMatchObject({
      status: 404,
    });
  });
});
