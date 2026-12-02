/**
 * Fixed clocks and billing config for pure selector tests.
 *
 * A selector test should name a moment and a policy, never read the wall
 * clock or the process environment. Future machine tickets share this fixture
 * so dunning windows, grace periods and period boundaries stay deterministic.
 */
export const FIXED_NOW_ISO = "2026-01-15T12:00:00.000Z";
export const FIXED_NOW = new Date(FIXED_NOW_ISO);

export type FixedClock = {
  now: Date;
  at: (iso: string) => Date;
  plusMs: (milliseconds: number) => Date;
  plusDays: (days: number) => Date;
  plusHours: (hours: number) => Date;
};

export function fixedClock(iso: string = FIXED_NOW_ISO): FixedClock {
  const now = new Date(iso);

  return {
    now,
    at: (value) => new Date(value),
    plusMs: (milliseconds) => new Date(now.getTime() + milliseconds),
    plusDays: (days) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000),
    plusHours: (hours) => new Date(now.getTime() + hours * 60 * 60 * 1000),
  };
}

export type TestBillingConfig = {
  dunningDays: number;
  graceMs: number;
  allowTestPayments: boolean;
  fiscalMode: "none" | "provider";
};

export const TEST_BILLING_CONFIG: TestBillingConfig = {
  dunningDays: 7,
  graceMs: 30 * 60 * 1000,
  allowTestPayments: false,
  fiscalMode: "none",
};

export function testBillingConfig(
  overrides: Partial<TestBillingConfig> = {},
): TestBillingConfig {
  return { ...TEST_BILLING_CONFIG, ...overrides };
}
