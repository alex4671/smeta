import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  canPayEstimate,
  estimatePaymentStatusFromProvider,
  milestoneRemainingMinor,
  parsePublicPaymentInput,
  paymentPurposeText,
  shareLinkAllowsPurpose,
} from "../../app/lib/payments/online";
import {
  allocatePayments,
  settledPaymentMinor,
  summarizeSchedule,
} from "../../app/lib/payments/schedule";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

const today = new Date("2026-01-01T00:00:00.000Z");

describe("public payment input", () => {
  it("accepts a stage with an optional part and an email", () => {
    const parsed = parsePublicPaymentInput(
      form({
        milestoneId: "stage-1",
        amount: "1 200,50",
        method: "sbp",
        email: "client@example.com",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        milestoneId: "stage-1",
        amountMinor: 120_050,
        method: "sbp",
        payerEmail: "client@example.com",
      },
    });
  });

  it("treats a blank amount as the whole remaining stage", () => {
    expect(
      parsePublicPaymentInput(
        form({ milestoneId: "stage-1", amount: "", method: "card" }),
      ),
    ).toMatchObject({
      ok: true,
      value: { amountMinor: null, method: "card", payerEmail: null },
    });
  });

  it("refuses an unknown method, a zero amount and a broken email", () => {
    expect(
      parsePublicPaymentInput(form({ milestoneId: "s", method: "cash" })).ok,
    ).toBe(false);
    expect(
      parsePublicPaymentInput(
        form({ milestoneId: "s", method: "card", amount: "0" }),
      ).ok,
    ).toBe(false);
    expect(
      parsePublicPaymentInput(
        form({
          milestoneId: "s",
          method: "card",
          email: "not-an-email",
        }),
      ).ok,
    ).toBe(false);
  });
});

describe("stage arithmetic", () => {
  it("subtracts settled and reserved money and clamps at zero", () => {
    expect(
      milestoneRemainingMinor({
        amountMinor: 10_000,
        allocatedMinor: 4_000,
        reservedMinor: 1_000,
      }),
    ).toBe(5_000);
    expect(
      milestoneRemainingMinor({
        amountMinor: 10_000,
        allocatedMinor: 12_000,
        reservedMinor: 0,
      }),
    ).toBe(0);
  });

  it("never returns negative money for any input (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (amountMinor, allocatedMinor, reservedMinor) => {
          const remaining = milestoneRemainingMinor({
            amountMinor,
            allocatedMinor,
            reservedMinor,
          });

          expect(remaining).toBeGreaterThanOrEqual(0);
          expect(remaining).toBeLessThanOrEqual(amountMinor);
        },
      ),
    );
  });

  it("counts only the unrefunded part of a succeeded receipt (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.constantFrom("succeeded", "refunded", "pending", "failed"),
        (amountMinor, refundedMinor, status) => {
          const settled = settledPaymentMinor({
            id: "p",
            amountMinor,
            refundedMinor,
            paidAt: today,
            status,
            method: "online",
          });

          expect(settled).toBeGreaterThanOrEqual(0);
          expect(settled).toBeLessThanOrEqual(
            status === "succeeded" ? amountMinor : 0,
          );
        },
      ),
    );
  });

  it("pays the chosen stage first and leaves the older stage alone", () => {
    const allocations = allocatePayments(
      [
        {
          id: "advance",
          kind: "advance",
          amountMinor: 500_000,
          dueDate: new Date("2026-01-01T00:00:00.000Z"),
          status: "planned",
          position: 0,
        },
        {
          id: "stage-2",
          kind: "stage",
          amountMinor: 500_000,
          dueDate: new Date("2026-02-01T00:00:00.000Z"),
          status: "planned",
          position: 1,
        },
      ],
      [
        {
          id: "p1",
          amountMinor: 200_000,
          paidAt: today,
          status: "succeeded",
          method: "online",
          milestoneId: "stage-2",
        },
      ],
      today,
    );

    expect(allocations).toEqual([
      {
        id: "advance",
        amountMinor: 500_000,
        allocatedMinor: 0,
        remainingMinor: 500_000,
        status: "expected",
      },
      {
        id: "stage-2",
        amountMinor: 500_000,
        allocatedMinor: 200_000,
        remainingMinor: 300_000,
        status: "partial",
      },
    ]);
  });

  it("keeps the derived totals coherent after a partial refund", () => {
    const summary = summarizeSchedule({
      totalMinor: 100_000,
      milestones: [
        {
          id: "stage-1",
          kind: "advance",
          amountMinor: 100_000,
          dueDate: today,
          status: "planned",
          position: 0,
        },
      ],
      payments: [
        {
          id: "p1",
          amountMinor: 60_000,
          refundedMinor: 20_000,
          paidAt: today,
          status: "succeeded",
          method: "online",
        },
      ],
      today,
    });

    expect(summary).toMatchObject({
      receivedMinor: 40_000,
      remainingDebtMinor: 60_000,
      overpaymentMinor: 0,
    });
  });
});

describe("public payment rules", () => {
  it("allows payment only for a sent or later estimate", () => {
    expect(canPayEstimate("draft")).toBe(false);
    expect(canPayEstimate("sent")).toBe(true);
    expect(canPayEstimate("approved")).toBe(true);
    expect(canPayEstimate("completed")).toBe(true);
    expect(canPayEstimate("rejected")).toBe(false);
    expect(canPayEstimate("archived")).toBe(false);
  });

  it("checks a link's purpose against the action", () => {
    expect(shareLinkAllowsPurpose("all", "payment")).toBe(true);
    expect(shareLinkAllowsPurpose("payment", "payment")).toBe(true);
    expect(shareLinkAllowsPurpose("payment", "approval")).toBe(false);
    expect(shareLinkAllowsPurpose("approval", "payment")).toBe(false);
    expect(shareLinkAllowsPurpose("view", "view")).toBe(true);
    expect(shareLinkAllowsPurpose("view", "payment")).toBe(false);
  });

  it("maps a provider status to the row status", () => {
    expect(estimatePaymentStatusFromProvider("succeeded", true)).toBe(
      "succeeded",
    );
    expect(estimatePaymentStatusFromProvider("pending", false)).toBe("pending");
    expect(estimatePaymentStatusFromProvider("canceled", false)).toBe("failed");
  });

  it("builds a bounded server-side purpose", () => {
    const purpose = paymentPurposeText({
      estimateTitle: "Ремонт кухни",
      estimateNumber: "12/2026",
      milestoneLabel: "Аванс",
    });

    expect(purpose).toContain("Аванс");
    expect(purpose).toContain("12/2026");
    expect(purpose.length).toBeLessThanOrEqual(500);
  });
});
