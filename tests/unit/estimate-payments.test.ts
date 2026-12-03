import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  estimateDebtMinor,
  openDebtMinor,
} from "../../app/lib/clients/clients";
import {
  allocatePayments,
  milestoneDerivedStatusLabel,
  milestoneKindLabel,
  parseMilestoneInput,
  parsePaymentInput,
  paymentMethodLabel,
  summarizeSchedule,
  type ScheduleMilestone,
  type SchedulePayment,
} from "../../app/lib/payments/schedule";

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

function form(entries: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(entries)) data.set(name, value);

  return data;
}

function milestone(
  id: string,
  amountMinor: number,
  dueDate: string,
  overrides: Partial<ScheduleMilestone> = {},
): ScheduleMilestone {
  return {
    id,
    kind: "stage",
    amountMinor,
    dueDate: day(dueDate),
    status: "planned",
    position: 0,
    ...overrides,
  };
}

function payment(
  id: string,
  amountMinor: number,
  paidAt: string,
  overrides: Partial<SchedulePayment> = {},
): SchedulePayment {
  return {
    id,
    amountMinor,
    paidAt: day(paidAt),
    status: "succeeded",
    method: "transfer",
    ...overrides,
  };
}

describe("payment schedule labels", () => {
  it("names the three milestone kinds and the manual methods", () => {
    expect(milestoneKindLabel("advance")).toBe("Аванс");
    expect(milestoneKindLabel("stage")).toBe("Этап");
    expect(milestoneKindLabel("final")).toBe("Остаток");
    expect(paymentMethodLabel("transfer")).toBe("Перевод");
    expect(paymentMethodLabel("cash")).toBe("Наличные");
    expect(paymentMethodLabel("other")).toBe("Другое");
    expect(milestoneDerivedStatusLabel("overdue")).toBe("Просрочен");
    expect(milestoneDerivedStatusLabel("paid")).toBe("Оплачен");
  });
});

describe("milestone input", () => {
  it("parses kind, amount, due date and status", () => {
    const parsed = parseMilestoneInput(
      form({
        kind: "advance",
        amount: "5 000,50",
        dueDate: "2026-01-15",
        status: "planned",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        kind: "advance",
        amountMinor: 500_050,
        dueDate: day("2026-01-15"),
        status: "planned",
      },
    });
  });

  it("rejects a zero amount, an unknown kind and a missing date", () => {
    expect(
      parseMilestoneInput(
        form({ kind: "stage", amount: "0", dueDate: "2026-01-15" }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseMilestoneInput(
        form({ kind: "nope", amount: "100", dueDate: "2026-01-15" }),
      ),
    ).toMatchObject({ ok: false });
    expect(
      parseMilestoneInput(form({ kind: "stage", amount: "100" })),
    ).toMatchObject({ ok: false });
  });
});

describe("manual payment input", () => {
  it("parses amount, date, method, comment and the overpayment flag", () => {
    const parsed = parsePaymentInput(
      form({
        amount: "6 000",
        paidAt: "2026-02-01",
        method: "cash",
        comment: "  Принял наличными ",
        allowOverpayment: "1",
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        amountMinor: 600_000,
        paidAt: day("2026-02-01"),
        method: "cash",
        comment: "Принял наличными",
        allowOverpayment: true,
      },
    });
  });

  it("does not accept online as a manual method", () => {
    expect(
      parsePaymentInput(
        form({
          amount: "100",
          paidAt: "2026-02-01",
          method: "online",
        }),
      ),
    ).toMatchObject({ ok: false });
  });

  it("rejects a missing amount, date or unknown method", () => {
    expect(
      parsePaymentInput(form({ paidAt: "2026-02-01", method: "cash" })),
    ).toMatchObject({ ok: false });
    expect(
      parsePaymentInput(form({ amount: "100", method: "cash" })),
    ).toMatchObject({ ok: false });
    expect(
      parsePaymentInput(
        form({ amount: "100", paidAt: "2026-02-01", method: "card" }),
      ),
    ).toMatchObject({ ok: false });
  });
});

describe("payment allocation", () => {
  const today = day("2026-01-01");

  it("pays the earliest milestone first and leaves the rest partial", () => {
    const allocations = allocatePayments(
      [
        milestone("m1", 500_000, "2026-01-10"),
        milestone("m2", 750_000, "2026-02-10"),
      ],
      [payment("p1", 600_000, "2026-01-05")],
      today,
    );

    expect(allocations).toMatchObject([
      { id: "m1", allocatedMinor: 500_000, remainingMinor: 0, status: "paid" },
      {
        id: "m2",
        allocatedMinor: 100_000,
        remainingMinor: 650_000,
        status: "partial",
      },
    ]);
  });

  it("orders payments by date, not by insertion", () => {
    const allocations = allocatePayments(
      [milestone("m1", 1_000, "2026-01-10")],
      [payment("late", 700, "2026-01-09"), payment("early", 500, "2026-01-02")],
      today,
    );

    expect(allocations[0]).toMatchObject({ allocatedMinor: 1_000 });
  });

  it("skips a canceled milestone and ignores a payment that has not settled", () => {
    const allocations = allocatePayments(
      [
        milestone("canceled", 9_000, "2026-01-10", { status: "canceled" }),
        milestone("m1", 1_000, "2026-01-11"),
      ],
      [
        payment("pending", 5_000, "2026-01-02", { status: "pending" }),
        payment("paid", 1_000, "2026-01-03"),
      ],
      today,
    );

    expect(allocations).toMatchObject([
      { id: "canceled", allocatedMinor: 0, status: "canceled" },
      { id: "m1", allocatedMinor: 1_000, status: "paid" },
    ]);
  });

  it("derives overdue from the calendar day, not a stored flag", () => {
    const allocations = allocatePayments(
      [
        milestone("past", 1_000, "2025-12-31"),
        milestone("today", 1_000, "2026-01-01"),
      ],
      [],
      today,
    );

    expect(allocations.map((entry) => entry.status)).toEqual([
      "overdue",
      "expected",
    ]);
  });

  it("marks a past due milestone overdue even when it is partly paid", () => {
    const allocations = allocatePayments(
      [milestone("past", 1_000, "2025-12-31")],
      [payment("p", 400, "2025-12-20")],
      today,
    );

    expect(allocations[0]).toMatchObject({
      allocatedMinor: 400,
      status: "overdue",
    });
  });

  it("never allocates more than a milestone or more than the money received", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 500_000 }), { maxLength: 5 }),
        fc.array(fc.integer({ min: 0, max: 500_000 }), { maxLength: 5 }),
        (amounts, payments) => {
          const allocations = allocatePayments(
            amounts.map((amount, index) =>
              milestone("m" + index, amount, "2026-01-10", {
                position: index,
              }),
            ),
            payments.map((amount, index) =>
              payment("p" + index, amount, "2026-01-02"),
            ),
            today,
          );
          const allocated = allocations.reduce(
            (sum, entry) => sum + entry.allocatedMinor,
            0,
          );
          const scheduled = amounts.reduce((sum, amount) => sum + amount, 0);
          const received = payments.reduce((sum, amount) => sum + amount, 0);

          expect(allocated).toBe(Math.min(scheduled, received));

          for (const [index, entry] of allocations.entries()) {
            expect(entry.allocatedMinor).toBeGreaterThanOrEqual(0);
            expect(entry.allocatedMinor).toBeLessThanOrEqual(amounts[index]);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("debt after payments", () => {
  it("subtracts payments only from the open estimate that received them", () => {
    expect(
      estimateDebtMinor({
        status: "sent",
        totalMinor: 1_000_000,
        receivedMinor: 300_000,
      }),
    ).toBe(700_000);
    expect(
      estimateDebtMinor({
        status: "completed",
        totalMinor: 1_000_000,
        receivedMinor: 0,
      }),
    ).toBe(0);
    expect(
      openDebtMinor([
        { status: "approved", totalMinor: 100_000, receivedMinor: 120_000 },
        { status: "sent", totalMinor: 50_000, receivedMinor: 0 },
      ]),
    ).toBe(50_000);
  });
});

describe("payment schedule summary", () => {
  const today = day("2026-01-01");

  it("splits the plan into received, expected, overdue and remaining debt", () => {
    const summary = summarizeSchedule({
      totalMinor: 1_250_000,
      milestones: [
        milestone("past", 750_000, "2025-12-20"),
        milestone("future", 500_000, "2026-02-01"),
      ],
      payments: [payment("p1", 600_000, "2025-12-10")],
      today,
    });

    expect(summary).toMatchObject({
      totalMinor: 1_250_000,
      receivedMinor: 600_000,
      scheduledMinor: 1_250_000,
      allocatedMinor: 600_000,
      overdueMinor: 150_000,
      expectedMinor: 500_000,
      remainingDebtMinor: 650_000,
      overpaymentMinor: 0,
      discrepancyMinor: 0,
    });
  });

  it("subtracts only settled payments and clamps the debt at zero", () => {
    const summary = summarizeSchedule({
      totalMinor: 1_000_000,
      milestones: [milestone("m", 1_000_000, "2026-02-01")],
      payments: [
        payment("ok", 1_200_000, "2026-01-02"),
        payment("pending", 500_000, "2026-01-03", { status: "pending" }),
        payment("failed", 500_000, "2026-01-04", { status: "failed" }),
        payment("refunded", 500_000, "2026-01-05", { status: "refunded" }),
      ],
      today,
    });

    expect(summary.receivedMinor).toBe(1_200_000);
    expect(summary.remainingDebtMinor).toBe(0);
    expect(summary.overpaymentMinor).toBe(200_000);
  });

  it("shows a signed discrepancy when the plan does not match the estimate", () => {
    const under = summarizeSchedule({
      totalMinor: 1_000_000,
      milestones: [milestone("m", 800_000, "2026-02-01")],
      payments: [],
      today,
    });
    const over = summarizeSchedule({
      totalMinor: 1_000_000,
      milestones: [milestone("m", 1_200_000, "2026-02-01")],
      payments: [],
      today,
    });

    expect(under.discrepancyMinor).toBe(-200_000);
    expect(over.discrepancyMinor).toBe(200_000);
  });

  it("keeps expected plus overdue equal to the unpaid plan", () => {
    const summary = summarizeSchedule({
      totalMinor: 1_500_000,
      milestones: [
        milestone("past", 400_000, "2025-12-20"),
        milestone("future", 200_000, "2026-02-01"),
        milestone("canceled", 9_000_000, "2025-12-01", {
          status: "canceled",
        }),
      ],
      payments: [payment("p", 100_000, "2025-12-10")],
      today,
    });

    expect(summary.expectedMinor + summary.overdueMinor).toBe(
      summary.scheduledMinor - summary.allocatedMinor,
    );
  });
});
