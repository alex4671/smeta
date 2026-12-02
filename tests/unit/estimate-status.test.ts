import { describe, expect, it } from "vitest";

import {
  ESTIMATE_STATUSES,
  ESTIMATE_STATUS_EVENTS,
  PUBLIC_ESTIMATE_STATUS_EVENTS,
  estimateStatusEventLabel,
  estimateStatusLabel,
  estimateStatusRank,
  isEstimateStatus,
  isPublicEstimateStatusEvent,
  nextEstimateStatus,
  normalizeEstimateStatus,
  type EstimateStatus,
  type EstimateStatusEvent,
} from "../../app/lib/estimates/status";

type Allowed = [EstimateStatus, EstimateStatusEvent, EstimateStatus];

const ALLOWED: Allowed[] = [
  ["draft", "send", "sent"],
  ["sent", "view", "viewed"],
  ["sent", "approve", "approved"],
  ["sent", "reject", "rejected"],
  ["viewed", "view", "viewed"],
  ["viewed", "approve", "approved"],
  ["viewed", "reject", "rejected"],
  ["approved", "start", "in_progress"],
  ["in_progress", "complete", "completed"],
  ["draft", "archive", "archived"],
  ["sent", "archive", "archived"],
  ["viewed", "archive", "archived"],
  ["approved", "archive", "archived"],
  ["in_progress", "archive", "archived"],
  ["completed", "archive", "archived"],
  ["rejected", "archive", "archived"],
  ["rejected", "reopen", "draft"],
  ["archived", "unarchive", "draft"],
];

function isAllowed(
  from: EstimateStatus,
  event: EstimateStatusEvent,
): EstimateStatus | null {
  const match = ALLOWED.find(
    ([source, candidate]) => source === from && candidate === event,
  );

  return match ? match[2] : null;
}

describe("estimate status policy", () => {
  it("names every status exactly once", () => {
    expect(ESTIMATE_STATUSES).toEqual([
      "draft",
      "sent",
      "viewed",
      "approved",
      "in_progress",
      "completed",
      "rejected",
      "archived",
    ]);
    expect(new Set(ESTIMATE_STATUSES).size).toBe(ESTIMATE_STATUSES.length);
  });

  it("allows exactly the documented transitions, for every status and event", () => {
    const cases = ESTIMATE_STATUSES.flatMap((from) =>
      ESTIMATE_STATUS_EVENTS.map((event) => ({
        from,
        event,
        expected: isAllowed(from, event),
      })),
    );
    const allowedCases = cases.filter((entry) => entry.expected !== null);
    const rejectedCases = cases.filter((entry) => entry.expected === null);

    expect(
      allowedCases.map((entry) => nextEstimateStatus(entry.from, entry.event)),
    ).toEqual(
      allowedCases.map((entry) => ({ applied: true, next: entry.expected })),
    );
    expect(
      rejectedCases.map((entry) => nextEstimateStatus(entry.from, entry.event)),
    ).toEqual(
      rejectedCases.map(() => ({
        applied: false,
        reason: "invalid_transition",
      })),
    );
  });

  it("treats a repeated view as an allowed no-op", () => {
    expect(nextEstimateStatus("viewed", "view")).toEqual({
      applied: true,
      next: "viewed",
    });
  });

  it("does not let a draft jump straight to approved or completed", () => {
    expect(nextEstimateStatus("draft", "approve").applied).toBe(false);
    expect(nextEstimateStatus("draft", "complete").applied).toBe(false);
    expect(nextEstimateStatus("in_progress", "approve").applied).toBe(false);
  });

  it("does not archive twice or unarchive a live estimate", () => {
    expect(nextEstimateStatus("archived", "archive").applied).toBe(false);
    expect(nextEstimateStatus("draft", "unarchive").applied).toBe(false);
  });

  it("lets a rejected estimate return to draft before it is sent again", () => {
    expect(nextEstimateStatus("rejected", "send").applied).toBe(false);
    expect(nextEstimateStatus("rejected", "reopen")).toEqual({
      applied: true,
      next: "draft",
    });
  });
});

describe("estimate status values", () => {
  it("defaults a missing or legacy value to draft", () => {
    expect(normalizeEstimateStatus(null)).toBe("draft");
    expect(normalizeEstimateStatus(undefined)).toBe("draft");
    expect(normalizeEstimateStatus("")).toBe("draft");
    expect(normalizeEstimateStatus("negotiation")).toBe("draft");
    expect(normalizeEstimateStatus("approved")).toBe("approved");
  });

  it("recognises only declared statuses", () => {
    for (const status of ESTIMATE_STATUSES) {
      expect(isEstimateStatus(status)).toBe(true);
    }

    expect(isEstimateStatus("deleted")).toBe(false);
    expect(isEstimateStatus(null)).toBe(false);
  });

  it("labels every status in Russian", () => {
    expect(ESTIMATE_STATUSES.map(estimateStatusLabel)).toEqual([
      "Черновик",
      "Отправлена",
      "Просмотрена",
      "Согласована",
      "В работе",
      "Завершена",
      "Отклонена",
      "В архиве",
    ]);
  });

  it("labels every event", () => {
    for (const event of ESTIMATE_STATUS_EVENTS) {
      expect(estimateStatusEventLabel(event).length).toBeGreaterThan(0);
    }
  });

  it("ranks statuses in workflow order for sorting", () => {
    const ranks = ESTIMATE_STATUSES.map(estimateStatusRank);

    expect(
      ranks.every((rank, index) => index === 0 || ranks[index - 1]! < rank),
    ).toBe(true);
    expect(estimateStatusRank("draft")).toBeLessThan(
      estimateStatusRank("completed"),
    );
  });
});

describe("public status events", () => {
  it("lets a public page view, approve or reject only", () => {
    expect(PUBLIC_ESTIMATE_STATUS_EVENTS).toEqual([
      "view",
      "approve",
      "reject",
    ]);

    for (const event of PUBLIC_ESTIMATE_STATUS_EVENTS) {
      expect(isPublicEstimateStatusEvent(event)).toBe(true);
    }

    expect(isPublicEstimateStatusEvent("send")).toBe(false);
    expect(isPublicEstimateStatusEvent("archive")).toBe(false);
    expect(isPublicEstimateStatusEvent("complete")).toBe(false);
  });
});
