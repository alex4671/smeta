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
import { loader as actPdfLoader } from "../../app/routes/_app.estimates_.$id.acts.$actId.pdf";
import { loader as publicPageLoader } from "../../app/routes/s.$token";
import { loader as publicActPdfLoader } from "../../app/routes/s.$token_.acts.$actId.pdf";
import { pdfText } from "../e2e/pdf-text";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ActsSchema = typeof import("../../app/lib/db/acts-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let actsSchema: ActsSchema;
let estimates: Estimates;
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

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

function statusOf(result: unknown): number {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

type ActBasisLine = { lineId: string };
type ActBasis = {
  revisionNumber: number | null;
  progress: { percentBasisPoints: number };
  lines: ActBasisLine[];
  acts: Array<{ id: string; number: string; periodLabel: string }>;
};

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  actsSchema = await import("../../app/lib/db/acts-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  share = await import("../../app/lib/estimates/share-token.server");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(actsSchema.estimateAct);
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

describe("act editor route", () => {
  it("issues, lists and downloads an act with a living QR", async () => {
    const estimateId = await seedEstimate();
    const basis = (await loadEditor(estimateId)).actBasis as ActBasis;
    const lineId = basis.lines[0]?.lineId;

    expect(lineId).toBeTruthy();
    expect(basis.revisionNumber).toBeNull();

    const issued = await runEditor(
      {
        intent: "issue-act",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        ["line." + lineId]: "2,5",
      },
      estimateId,
    );

    expect(issued.thrown).toBeUndefined();
    expect(String(dataOf(issued.result).ok)).toMatch(
      /^Акт АКТ-\d{4}-0001 сформирован\.$/,
    );

    const loaded = (await loadEditor(estimateId)).actBasis as ActBasis;

    expect(loaded.revisionNumber).toBe(1);
    expect(loaded.progress.percentBasisPoints).toBe(2_500);
    expect(loaded.acts).toHaveLength(1);
    expect(loaded.acts[0]).toMatchObject({
      number: expect.stringMatching(/^АКТ-\d{4}-0001$/),
      periodLabel: "01.12.2026 — 15.12.2026",
    });
    expect(loaded.lines[0]).toMatchObject({
      lineId,
      plannedQuantityMilli: 10_000,
      closedQuantityMilli: 2_500,
      remainingQuantityMilli: 7_500,
    });

    const actId = loaded.acts[0]!.id;
    const response = (await (actPdfLoader as unknown as RouteHandler)({
      request: new Request(
        "http://localhost/estimates/" + estimateId + "/acts/" + actId + "/pdf",
      ),
      params: { id: estimateId, actId },
      context: {},
    })) as Response;
    const body = Buffer.from(await response.arrayBuffer());
    const text = await pdfText(body);
    const active = await share.getActiveShareLink(estimateId);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toContain(
      "filename*=UTF-8''",
    );
    expect(text).toContain("Акт выполненных работ");
    expect(text).toContain("01.12.2026 — 15.12.2026");
    expect(text).toContain("2 500");
    expect(text).toContain("ИП Иванов Иван Иванович");
    expect(text).toContain("7701234567");
    expect(text).toContain("Подпись исполнителя");
    expect(text).toContain("Подпись заказчика");
    expect(text).toContain("/s/" + active?.token);
  });

  it("warns about a duplicate period and writes only after confirmation", async () => {
    const estimateId = await seedEstimate();
    const basis = (await loadEditor(estimateId)).actBasis as ActBasis;
    const lineId = basis.lines[0]!.lineId;
    const fields = {
      intent: "issue-act",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-15",
      ["line." + lineId]: "2,5",
    };

    expect((await runEditor(fields, estimateId)).thrown).toBeUndefined();

    const duplicate = await runEditor(fields, estimateId);

    expect(duplicate.thrown).toBeUndefined();
    expect(statusOf(duplicate.result)).toBe(409);
    expect(dataOf(duplicate.result).actDuplicate).toMatchObject({
      number: expect.stringMatching(/^АКТ-\d{4}-0001$/),
      periodLabel: "01.12.2026 — 15.12.2026",
    });
    expect(
      ((await loadEditor(estimateId)).actBasis as ActBasis).acts,
    ).toHaveLength(1);

    const confirmed = await runEditor(
      { ...fields, confirmDuplicate: "1" },
      estimateId,
    );

    expect(confirmed.thrown).toBeUndefined();
    expect(
      ((await loadEditor(estimateId)).actBasis as ActBasis).acts,
    ).toHaveLength(2);
  });

  it("answers another user's estimate and act with 404", async () => {
    const foreign = await seedEstimate("user-b");

    expect(
      (
        await runEditor(
          {
            intent: "issue-act",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-15",
            "line.anything": "1",
          },
          foreign,
        )
      ).thrown?.status,
    ).toBe(404);

    const own = await seedEstimate();
    const basis = (await loadEditor(own)).actBasis as ActBasis;

    await runEditor(
      {
        intent: "issue-act",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        ["line." + basis.lines[0]!.lineId]: "1",
      },
      own,
    );

    let pdfError: Response | undefined;

    try {
      await (actPdfLoader as unknown as RouteHandler)({
        request: new Request(
          "http://localhost/estimates/" + own + "/acts/foreign/pdf",
        ),
        params: { id: own, actId: "foreign" },
        context: {},
      });
    } catch (error) {
      if (error instanceof Response) pdfError = error;
      else throw error;
    }

    expect(pdfError?.status).toBe(404);
  });
});

describe("public act progress", () => {
  it("shows the progress and serves the same act PDF by the share token", async () => {
    const estimateId = await seedEstimate();
    const basis = (await loadEditor(estimateId)).actBasis as ActBasis;
    const lineId = basis.lines[0]!.lineId;

    expect(
      (
        await runEditor(
          {
            intent: "issue-act",
            periodStart: "2026-12-01",
            periodEnd: "2026-12-15",
            ["line." + lineId]: "4",
          },
          estimateId,
        )
      ).thrown,
    ).toBeUndefined();

    const active = await share.getActiveShareLink(estimateId);

    if (!active?.token) throw new Error("share link missing");

    const page = (await (publicPageLoader as unknown as RouteHandler)({
      request: new Request("http://localhost/s/" + active.token),
      params: { token: active.token },
      context: {},
    })) as {
      acts: {
        percentLabel: string;
        closedLabel: string;
        items: Array<{ id: string; periodLabel: string; pdfHref: string }>;
      } | null;
    };

    expect(page.acts?.percentLabel).toBe("40%");
    expect(page.acts?.closedLabel).toBe("4 000 ₽");
    expect(page.acts?.items[0]?.periodLabel).toBe("01.12.2026 — 15.12.2026");

    const actId = page.acts!.items[0]!.id;
    const response = (await (publicActPdfLoader as unknown as RouteHandler)({
      request: new Request(
        "http://localhost/s/" + active.token + "/acts/" + actId + "/pdf",
      ),
      params: { token: active.token, actId },
      context: {},
    })) as Response;
    const text = await pdfText(Buffer.from(await response.arrayBuffer()));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(text).toContain("Акт выполненных работ");
    expect(text).toContain("40%");
  });

  it("answers an act of another estimate by the same token with 404", async () => {
    const first = await seedEstimate();
    const second = await seedEstimate();
    const firstBasis = (await loadEditor(first)).actBasis as ActBasis;
    const secondBasis = (await loadEditor(second)).actBasis as ActBasis;

    await runEditor(
      {
        intent: "issue-act",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        ["line." + firstBasis.lines[0]!.lineId]: "1",
      },
      first,
    );
    const secondLink = await share.issueShareLink("user-a", second);
    const secondActive = await share.getActiveShareLink(second);

    if (!secondLink?.token || !secondActive?.token) {
      throw new Error("share link missing");
    }

    const loaded = (await loadEditor(first)).actBasis as ActBasis;
    let error: Response | undefined;

    try {
      await (publicActPdfLoader as unknown as RouteHandler)({
        request: new Request(
          "http://localhost/s/" +
            secondActive.token +
            "/acts/" +
            loaded.acts[0]!.id +
            "/pdf",
        ),
        params: { token: secondActive.token, actId: loaded.acts[0]!.id },
        context: {},
      });
    } catch (caught) {
      if (caught instanceof Response) error = caught;
      else throw caught;
    }

    expect(error?.status).toBe(404);
    expect(secondBasis.lines).toHaveLength(1);
  });
});
