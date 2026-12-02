import { describe, expect, it } from "vitest";

import type { ProviderRefund } from "../../app/lib/billing/gateway.server";
import {
  CONSENT_PHASES,
  RECEIPT_PHASES,
  REFUND_PHASES,
  consentPhase,
  decideRefundApplication,
  receiptPhase,
  refundPhase,
  refundPhaseForProvider,
  type RefundApplicationRow,
} from "../../app/lib/billing/money-state.server";

function refundRow(
  overrides: Partial<RefundApplicationRow> = {},
): RefundApplicationRow {
  return {
    status: "pending",
    providerRefundId: null,
    amountMinor: 32_666,
    currency: "RUB",
    receiptState: "none",
    ...overrides,
  };
}

function providerRefund(
  overrides: Partial<ProviderRefund> = {},
): ProviderRefund {
  return {
    id: "provider-refund-1",
    status: "succeeded",
    amount: { value: "326.66", currency: "RUB" },
    createdAt: null,
    ...overrides,
  };
}

describe("refund phase", () => {
  it("names no refund at all", () => {
    const phase = refundPhase(null);

    expect(phase.phase).toBe("none");
    expect(phase.status).toBeNull();
    expect(phase.isTerminal).toBe(false);
    expect(phase.awaitsProviderCall).toBe(false);
    expect(phase.awaitsProviderCopy).toBe(false);
  });

  it("names a pending row with no provider identifier as unsent", () => {
    const phase = refundPhase(refundRow());

    expect(phase).toMatchObject({
      phase: "pending_unsent",
      status: "pending",
      providerRefundId: null,
      isTerminal: false,
      awaitsProviderCall: true,
      awaitsProviderCopy: false,
    });
  });

  it("names a pending row with a provider identifier as sent", () => {
    const phase = refundPhase(
      refundRow({ providerRefundId: "provider-refund-1" }),
    );

    expect(phase).toMatchObject({
      phase: "pending_sent",
      status: "pending",
      providerRefundId: "provider-refund-1",
      isTerminal: false,
      awaitsProviderCall: false,
      awaitsProviderCopy: true,
    });
  });

  it("keeps the settled phases terminal", () => {
    for (const status of ["succeeded", "canceled"] as const) {
      const phase = refundPhase(refundRow({ status }));

      expect(phase.phase).toBe(status);
      expect(phase.isTerminal).toBe(true);
      expect(phase.awaitsProviderCall).toBe(false);
      expect(phase.awaitsProviderCopy).toBe(false);
    }
  });

  it("always names a member of the refund phase union", () => {
    for (const status of [
      "pending",
      "succeeded",
      "canceled",
      "failed",
    ] as const) {
      for (const providerRefundId of [null, "provider-refund-1"]) {
        expect(REFUND_PHASES).toContain(
          refundPhase(refundRow({ status, providerRefundId })).phase,
        );
      }
    }
  });
});

describe("refund application decision", () => {
  it("applies a pending provider copy and writes the identifier", () => {
    const row = refundRow();
    const decision = decideRefundApplication(
      row,
      providerRefund({ status: "pending" }),
      "none",
    );

    expect(decision).toEqual({
      kind: "apply",
      status: "pending",
      receiptState: "none",
      providerRefundId: "provider-refund-1",
    });

    const phase = refundPhaseForProvider(row, decision);

    expect(phase.phase).toBe("pending_sent");
    expect(phase.status).toBe("pending");
    expect(phase.providerRefundId).toBe("provider-refund-1");
  });

  it("settles a successful provider copy", () => {
    const row = refundRow({ providerRefundId: "provider-refund-1" });
    const decision = decideRefundApplication(row, providerRefund(), "none");

    expect(decision).toEqual({
      kind: "apply",
      status: "succeeded",
      receiptState: "none",
      providerRefundId: "provider-refund-1",
    });
    expect(refundPhaseForProvider(row, decision).phase).toBe("succeeded");
  });

  it("settles a canceled provider copy", () => {
    const decision = decideRefundApplication(
      refundRow(),
      providerRefund({ status: "canceled" }),
      "none",
    );

    expect(decision).toMatchObject({ kind: "apply", status: "canceled" });
    expect(refundPhaseForProvider(refundRow(), decision).phase).toBe(
      "canceled",
    );
  });

  it("keeps the refund receipt pending after a successful provider-mode refund", () => {
    const row = refundRow({ receiptState: "pending" });
    const decision = decideRefundApplication(row, providerRefund(), "provider");

    expect(decision).toEqual({
      kind: "apply",
      status: "succeeded",
      receiptState: "pending",
      providerRefundId: "provider-refund-1",
    });
    // The known quirk: the provider refund carries its receipt, but the stored
    // row stays pending forever, so the refund receipt phase stays pending.
    expect(refundPhaseForProvider(row, decision).phase).toBe("succeeded");
    expect(receiptPhase("pending", "provider")).toBe("pending");
  });

  it("does not apply a duplicate provider copy to a settled row", () => {
    const row = refundRow({
      status: "succeeded",
      providerRefundId: "provider-refund-1",
    });

    expect(decideRefundApplication(row, providerRefund(), "none")).toEqual({
      kind: "already_succeeded",
    });
    expect(
      refundPhaseForProvider(row, { kind: "already_succeeded" }).phase,
    ).toBe("succeeded");
  });

  it("names a provider identifier disagreement as a mismatch without settling", () => {
    const row = refundRow({ providerRefundId: "provider-refund-1" });
    const decision = decideRefundApplication(
      row,
      providerRefund({ id: "provider-refund-2" }),
      "none",
    );

    expect(decision).toEqual({
      kind: "mismatch",
      reason: "provider_refund_id",
    });

    const phase = refundPhaseForProvider(row, decision);

    expect(phase.phase).toBe("mismatch");
    expect(phase.reason).toBe("provider_refund_id");
    // Mismatch is not persisted: the stored row is still pending.
    expect(phase.status).toBe("pending");
    expect(phase.isTerminal).toBe(false);
  });

  it("names an amount disagreement as a mismatch without settling", () => {
    const decision = decideRefundApplication(
      refundRow(),
      providerRefund({ amount: { value: "300.00", currency: "RUB" } }),
      "none",
    );

    expect(decision).toEqual({ kind: "mismatch", reason: "amount" });
    expect(refundPhaseForProvider(refundRow(), decision)).toMatchObject({
      phase: "mismatch",
      reason: "amount",
      status: "pending",
    });
  });

  it("names a currency disagreement as an amount mismatch", () => {
    expect(
      decideRefundApplication(
        refundRow(),
        providerRefund({ amount: { value: "326.66", currency: "USD" } }),
        "none",
      ),
    ).toEqual({ kind: "mismatch", reason: "amount" });
  });

  it("accepts the provider's lowercase currency", () => {
    expect(
      decideRefundApplication(
        refundRow(),
        providerRefund({ amount: { value: "326.66", currency: "rub" } }),
        "none",
      ),
    ).toMatchObject({ kind: "apply", status: "succeeded" });
  });
});

describe("consent phase", () => {
  it("names an open record", () => {
    expect(consentPhase({ revokedAt: null, revocationChannel: null })).toEqual({
      phase: "open",
      revokedAt: null,
      channel: null,
    });
  });

  it("names a revoked record with its evidence", () => {
    const revokedAt = new Date("2026-01-15T12:00:00.000Z");

    expect(consentPhase({ revokedAt, revocationChannel: "account" })).toEqual({
      phase: "revoked",
      revokedAt,
      channel: "account",
    });

    expect(CONSENT_PHASES).toEqual(["open", "revoked"]);
  });
});

describe("receipt phase", () => {
  it("makes not_required the only reachable phase in the self-employed mode", () => {
    for (const state of ["none", "pending", "sent", "failed"] as const) {
      expect(receiptPhase(state, "none")).toBe("not_required");
    }
  });

  it("maps the stored states in the provider mode", () => {
    const cases: Array<["none" | "pending" | "sent" | "failed", string]> = [
      ["none", "not_required"],
      ["pending", "pending"],
      ["sent", "sent"],
      ["failed", "failed"],
    ];

    for (const [state, phase] of cases) {
      expect(receiptPhase(state, "provider")).toBe(phase);
    }

    expect(RECEIPT_PHASES).toEqual([
      "not_required",
      "pending",
      "sent",
      "failed",
    ]);
  });
});
