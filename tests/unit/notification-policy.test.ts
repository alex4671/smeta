import { describe, expect, it } from "vitest";

import {
  deliverySkipReason,
  deliveryUpdateForOutcome,
  digestBucketStart,
  digestDue,
  enabledChannels,
  NOTIFICATION_MAX_ATTEMPTS,
  notificationNextAttemptAt,
  notificationRateLimitApplies,
  notificationRateLimited,
  notificationRetryDelayMs,
  notificationShouldRetry,
} from "../../app/lib/notifications/policy";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

describe("notification retry ladder", () => {
  it("waits longer after every failed attempt", () => {
    expect(notificationRetryDelayMs(1)).toBe(1 * MINUTE_MS);
    expect(notificationRetryDelayMs(2)).toBe(5 * MINUTE_MS);
    expect(notificationRetryDelayMs(3)).toBe(30 * MINUTE_MS);
    expect(notificationRetryDelayMs(4)).toBe(2 * 60 * MINUTE_MS);
    expect(notificationRetryDelayMs(5)).toBe(6 * 60 * MINUTE_MS);
  });

  it("caps the delay at the last rung", () => {
    expect(notificationRetryDelayMs(99)).toBe(notificationRetryDelayMs(5));
  });

  it("stops retrying once the attempt budget is spent", () => {
    expect(notificationShouldRetry(4, 5)).toBe(true);
    expect(notificationShouldRetry(5, 5)).toBe(false);

    const now = new Date("2026-12-02T12:00:00.000Z");

    expect(notificationNextAttemptAt(1, now, 5)).toEqual(
      new Date("2026-12-02T12:01:00.000Z"),
    );
    expect(notificationNextAttemptAt(5, now, 5)).toBeNull();
  });

  it("uses the configured budget, not the module default", () => {
    expect(NOTIFICATION_MAX_ATTEMPTS).toBe(5);
    expect(notificationShouldRetry(2, 3)).toBe(true);
    expect(notificationShouldRetry(3, 3)).toBe(false);
  });
});

describe("delivery outcome", () => {
  const now = new Date("2026-12-02T12:00:00.000Z");

  it("marks a successful send terminal", () => {
    expect(deliveryUpdateForOutcome({ status: "sent" }, 1, now)).toEqual({
      state: "sent",
      lastError: null,
      nextAttemptAt: null,
    });
  });

  it("marks a skip terminal with its named reason", () => {
    expect(
      deliveryUpdateForOutcome(
        { status: "skipped", reason: "unconfigured" },
        1,
        now,
      ),
    ).toEqual({
      state: "skipped",
      lastError: "unconfigured",
      nextAttemptAt: null,
    });
  });

  it("schedules a failed attempt from the backoff ladder", () => {
    expect(
      deliveryUpdateForOutcome({ status: "failed", error: "Timeout" }, 2, now),
    ).toEqual({
      state: "failed",
      lastError: "Timeout",
      nextAttemptAt: new Date("2026-12-02T12:05:00.000Z"),
    });
  });

  it("keeps the last failure when the budget is spent", () => {
    expect(
      deliveryUpdateForOutcome({ status: "failed", error: "Timeout" }, 5, now),
    ).toEqual({
      state: "failed",
      lastError: "Timeout",
      nextAttemptAt: null,
    });
  });
});

describe("rate limit and skip gates", () => {
  it("counts the limit as already reached", () => {
    expect(notificationRateLimited(19, 20)).toBe(false);
    expect(notificationRateLimited(20, 20)).toBe(true);
    expect(notificationRateLimited(200, 0)).toBe(false);
  });

  it("burst-guards views but never drops an approval or a payment", () => {
    expect(notificationRateLimitApplies("estimate.viewed")).toBe(true);
    expect(notificationRateLimitApplies("estimate.approved")).toBe(false);
    expect(notificationRateLimitApplies("payment.received")).toBe(false);
  });

  it("ranks a disabled channel before an unconfigured one", () => {
    expect(
      deliverySkipReason({
        channelEnabled: false,
        channelConfigured: false,
        rateLimited: true,
      }),
    ).toBe("channel_disabled");
    expect(
      deliverySkipReason({
        channelEnabled: true,
        channelConfigured: false,
        rateLimited: false,
      }),
    ).toBe("unconfigured");
    expect(
      deliverySkipReason({
        channelEnabled: true,
        channelConfigured: true,
        rateLimited: true,
      }),
    ).toBe("rate_limited");
    expect(
      deliverySkipReason({
        channelEnabled: true,
        channelConfigured: true,
        rateLimited: false,
      }),
    ).toBeNull();
  });

  it("lists only the channels the user switched on", () => {
    expect(
      enabledChannels({
        emailEnabled: true,
        telegramEnabled: false,
        pushEnabled: true,
      }),
    ).toEqual(["email", "push"]);
  });
});

describe("digest window", () => {
  const day = DAY_MS;

  it("floors a moment to the start of its window", () => {
    const now = new Date("2026-12-02T12:34:56.000Z");

    expect(digestBucketStart(now, day)).toBe(
      Date.parse("2026-12-02T00:00:00.000Z"),
    );
  });

  it("is due when the user never had a digest", () => {
    expect(digestDue(null, new Date("2026-12-02T12:00:00.000Z"), day)).toBe(
      true,
    );
  });

  it("is not due twice inside one window", () => {
    const last = new Date("2026-12-02T09:00:00.000Z");

    expect(digestDue(last, new Date("2026-12-02T23:59:00.000Z"), day)).toBe(
      false,
    );
    expect(digestDue(last, new Date("2026-12-03T00:01:00.000Z"), day)).toBe(
      true,
    );
  });
});
