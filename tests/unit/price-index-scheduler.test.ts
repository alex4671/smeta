import { afterEach, describe, expect, it } from "vitest";

import {
  ensurePriceIndexScheduler,
  priceIndexSchedulerStatus,
  stopPriceIndexScheduler,
  PRICE_INDEX_TICK_INTERVAL_MS,
} from "../../app/lib/price-index/scheduler.server";

afterEach(() => {
  stopPriceIndexScheduler();
});

describe("price index scheduler", () => {
  it("starts one interval and stops it again", () => {
    expect(priceIndexSchedulerStatus()).toMatchObject({
      running: false,
      intervalMs: PRICE_INDEX_TICK_INTERVAL_MS,
    });

    ensurePriceIndexScheduler("request");
    ensurePriceIndexScheduler("request");

    expect(priceIndexSchedulerStatus()).toMatchObject({
      running: true,
      stale: false,
    });

    stopPriceIndexScheduler();

    expect(priceIndexSchedulerStatus().running).toBe(false);
  });
});
