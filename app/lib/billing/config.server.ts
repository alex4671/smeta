/**
 * Billing configuration, read fresh on every call.
 *
 * Reading per call (rather than freezing at import) keeps the app bootable
 * without provider credentials and lets a test or an operator change a switch
 * without a module-registry reset. Renewals and annual sales are on by default
 * and can be stopped with BILLING_RENEWALS_ENABLED=false and
 * BILLING_ANNUAL_ENABLED=false. Checkout refuses with a clear message when the
 * shop is unconfigured, test-mode charges grant nothing, and fiscal receipts
 * are the self-employed / hand-written mode.
 */

import { legalVersionFromEnv } from "../legal/version";

export type FiscalMode = "none" | "provider";

export type BillingConfig = {
  shopId: string | null;
  secretKey: string | null;
  apiUrl: string;
  renewalsEnabled: boolean;
  renewalIntervalMs: number;
  annualEnabled: boolean;
  /**
   * Demo/staging switch. When on, a provider test-mode charge is treated as a
   * real one: it activates the subscription, grants entitlement and can be
   * refunded. Off by default, because a test charge moved no money and a
   * leaked test key must never buy real access.
   */
  allowTestPayments: boolean;
  /**
   * Tolerance for a late scheduler tick. Provides access for this long after
   * an active period ends, so a renewal that runs minutes late does not lock
   * the payer out.
   */
  entitlementGraceMinutes: number;
  dunningDays: number;
  retryDelaysHours: number[];
  preChargeNoticeDays: number;
  fiscalMode: FiscalMode;
  receiptVatCode: number | null;
  receiptPaymentSubject: string;
  receiptPaymentMode: string;
  termsVersion: string;
  webhookIps: string[];
};

/** The provider's published webhook ranges; override only for tests. */
export const DEFAULT_WEBHOOK_IPS = [
  "185.71.76.0/27",
  "185.71.77.0/27",
  "77.75.153.0/25",
  "77.75.156.11",
  "77.75.156.35",
  "77.75.154.128/25",
  "2a02:5180::/32",
];

const DEFAULT_API_URL = "https://api.yookassa.ru/v3";
/**
 * The retry ladder, in hours after the attempt that failed. It fits inside the
 * default seven-day dunning window: the attempts land at about +24h, +72h and
 * +144h from the first failure, so the final rung is reached before access
 * ends rather than being cut off by the window.
 */
const DEFAULT_RETRY_DELAYS_HOURS = [24, 48, 72];

function stringEnv(name: string): string | null {
  const value = process.env[name]?.trim();

  return value ? value : null;
}

function booleanEnv(name: string, fallback: boolean): boolean {
  const value = stringEnv(name)?.toLowerCase();

  if (value === undefined || value === null) return fallback;
  if (value === "true" || value === "1" || value === "yes") return true;
  if (value === "false" || value === "0" || value === "no") return false;

  return fallback;
}

function integerEnv(
  name: string,
  fallback: number,
  { min = 0 }: { min?: number } = {},
): number {
  const raw = stringEnv(name);
  if (!raw) return fallback;

  const value = Number(raw);

  return Number.isInteger(value) && value >= min ? value : fallback;
}

function hoursEnv(name: string, fallback: number[]): number[] {
  const raw = stringEnv(name);
  if (!raw) return fallback;

  const parsed = raw
    .split(",")
    .map((entry) => Number(entry.trim()))
    .filter((entry) => Number.isFinite(entry) && entry > 0);

  return parsed.length > 0 ? parsed : fallback;
}

function fiscalModeEnv(): FiscalMode {
  const raw = stringEnv("BILLING_FISCAL_MODE");

  // A typo must not silently turn receipts off: that would ship real charges
  // with no legal receipt and no startup failure.
  if (!raw) return "none";

  const normalised = raw.toLowerCase();

  if (normalised === "none" || normalised === "provider") {
    return normalised;
  }

  throw new Error(
    'Billing is misconfigured: BILLING_FISCAL_MODE must be "none" or "provider", got "' +
      raw +
      '".',
  );
}

/**
 * Receipt configuration is only meaningful in `provider` mode, where every
 * charge needs a complete tax item. Startup wiring (ticket 10) turns a
 * non-empty list into a hard failure; checkout refuses meanwhile.
 */
export function fiscalConfigIssues(
  config: BillingConfig = billingConfig(),
): string[] {
  if (config.fiscalMode !== "provider") return [];

  const issues: string[] = [];

  if (
    config.receiptVatCode === null ||
    !Number.isInteger(config.receiptVatCode) ||
    config.receiptVatCode < 1 ||
    config.receiptVatCode > 6
  ) {
    issues.push("BILLING_RECEIPT_VAT_CODE должен быть целым числом от 1 до 6.");
  }

  if (!config.receiptPaymentSubject) {
    issues.push("BILLING_RECEIPT_PAYMENT_SUBJECT должен быть задан.");
  }

  if (!config.receiptPaymentMode) {
    issues.push("BILLING_RECEIPT_PAYMENT_MODE должен быть задан.");
  }

  return issues;
}

export function billingConfig(): BillingConfig {
  const vatRaw = stringEnv("BILLING_RECEIPT_VAT_CODE");
  const vatCode = vatRaw === null ? null : Number(vatRaw);

  return {
    shopId: stringEnv("YOOKASSA_SHOP_ID"),
    secretKey: stringEnv("YOOKASSA_SECRET_KEY"),
    apiUrl: (stringEnv("YOOKASSA_API_URL") ?? DEFAULT_API_URL).replace(
      /\/+$/,
      "",
    ),
    renewalsEnabled: booleanEnv("BILLING_RENEWALS_ENABLED", true),
    renewalIntervalMs: integerEnv("BILLING_RENEWAL_INTERVAL_MS", 300_000, {
      min: 1_000,
    }),
    annualEnabled: booleanEnv("BILLING_ANNUAL_ENABLED", true),
    allowTestPayments: booleanEnv("BILLING_ALLOW_TEST_PAYMENTS", false),
    entitlementGraceMinutes: integerEnv(
      "BILLING_ENTITLEMENT_GRACE_MINUTES",
      30,
    ),
    dunningDays: integerEnv("BILLING_DUNNING_DAYS", 7),
    retryDelaysHours: hoursEnv(
      "BILLING_RETRY_DELAYS_HOURS",
      DEFAULT_RETRY_DELAYS_HOURS,
    ),
    preChargeNoticeDays: integerEnv("BILLING_PRE_CHARGE_NOTICE_DAYS", 3),
    fiscalMode: fiscalModeEnv(),
    receiptVatCode: Number.isInteger(vatCode) ? vatCode : null,
    receiptPaymentSubject:
      stringEnv("BILLING_RECEIPT_PAYMENT_SUBJECT") ?? "service",
    receiptPaymentMode:
      stringEnv("BILLING_RECEIPT_PAYMENT_MODE") ?? "full_payment",
    termsVersion: legalVersionFromEnv(stringEnv("BILLING_TERMS_VERSION")),
    webhookIps:
      stringEnv("BILLING_WEBHOOK_IPS")
        ?.split(",")
        .map((entry) => entry.trim())
        .filter(Boolean) ?? DEFAULT_WEBHOOK_IPS,
  };
}

/**
 * Whether checkout can reach the provider and issue the receipt it promises.
 * Kept separate from the credentials so the UI can explain which part is
 * missing instead of saying "not configured" at the provider call.
 */
export function checkoutConfigurationError(
  config: BillingConfig = billingConfig(),
): string | null {
  if (!config.shopId || !config.secretKey) {
    return "Оплата ещё не настроена. Укажите идентификатор магазина и секретный ключ ЮKassa.";
  }

  const fiscalIssues = fiscalConfigIssues(config);

  if (fiscalIssues.length > 0) {
    return "Чеки об оплате настроены неверно: " + fiscalIssues[0];
  }

  return null;
}

/**
 * Fail at process start, not at charge time, when provider receipts are
 * enabled without a complete tax item. A misconfigured deployment must not
 * boot and then discover it cannot issue a legal receipt for a real payment.
 *
 * The self-employed mode is legitimate but easy to mistake for automation, so
 * production gets one explicit warning per start: the per-charge receipt is a
 * manual routine, not something this application sends.
 */
function enforceStartupFiscalConfiguration(): void {
  const config = billingConfig();
  const issues = fiscalConfigIssues(config);

  if (issues.length > 0) {
    throw new Error(
      "Billing is misconfigured: fiscal receipts are enabled but their tax configuration is incomplete. " +
        issues.join(" "),
    );
  }

  if (config.fiscalMode === "none" && process.env.NODE_ENV === "production") {
    console.warn(
      "Billing receipts are disabled (BILLING_FISCAL_MODE=none): self-employed receipts are a manual routine. No charge or refund will carry a provider-issued receipt.",
    );
  }
}

enforceStartupFiscalConfiguration();
