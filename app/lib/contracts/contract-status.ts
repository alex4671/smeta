/**
 * Contract vocabulary that the customer and the owner pages also need.
 *
 * This module deliberately has no zod, no snapshot builder and no totals: the
 * public and editor panels import it into the browser bundle, while the heavy
 * snapshot and parsing live in `contract.ts` on the server.
 */

export const CONTRACT_STATUSES = ["issued", "signed", "terminated"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

const STATUS_LABEL: Record<ContractStatus, string> = {
  issued: "Ожидает подписи",
  signed: "Подписан",
  terminated: "Расторгнут",
};

/** An unknown stored value reads as issued rather than breaking the page. */
export function readContractStatus(value: unknown): ContractStatus {
  return typeof value === "string" &&
    (CONTRACT_STATUSES as readonly string[]).includes(value)
    ? (value as ContractStatus)
    : "issued";
}

export function contractStatusLabel(status: unknown): string {
  return STATUS_LABEL[readContractStatus(status)];
}

export function canSignContract(status: unknown): boolean {
  return readContractStatus(status) === "issued";
}

export function canTerminateContract(status: unknown): boolean {
  return readContractStatus(status) !== "terminated";
}

export const CONTRACT_SIGNATURE_METHODS = ["click", "otp"] as const;
export type ContractSignatureMethod =
  (typeof CONTRACT_SIGNATURE_METHODS)[number];

export function readContractSignatureMethod(
  value: unknown,
): ContractSignatureMethod | null {
  return typeof value === "string" &&
    (CONTRACT_SIGNATURE_METHODS as readonly string[]).includes(value)
    ? (value as ContractSignatureMethod)
    : null;
}

export function contractSignatureMethodLabel(method: unknown): string {
  switch (method) {
    case "otp":
      return "Код на email";
    case "click":
      return "Подтверждение кликом";
    default:
      return "Не указан";
  }
}

export const CONTRACT_NAME_MAX = 100;
export const CONTRACT_PHONE_MAX = 32;
export const CONTRACT_EMAIL_MAX = 254;
export const CONTRACT_REASON_MAX = 1000;
export const CONTRACT_CODE_LENGTH = 6;
export const CONTRACT_HASH_SHORT_LENGTH = 16;

/** A short fingerprint for a list; the PDF prints the full hash. */
export function contractHashShort(hash: string): string {
  return hash.length <= CONTRACT_HASH_SHORT_LENGTH
    ? hash
    : hash.slice(0, CONTRACT_HASH_SHORT_LENGTH) + "…";
}
