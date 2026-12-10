import { idempotencyKey } from "../email/idempotency.server";
import { sendTemplateEmail } from "../email/send-template.server";
import { notificationEmailConfigured } from "../notifications/config.server";

/**
 * The only seam that sends a contract signature code. Email reuses the
 * existing Nightmail channel; when it is not configured the error is named, so
 * the public page can say honestly that a code cannot be sent and offer the
 * click method. SMS is not implemented at all.
 */

export class ContractCodeEmailUnavailable extends Error {
  constructor() {
    super("Contract signature email is not configured.");
    this.name = "ContractCodeEmailUnavailable";
  }
}

export async function deliverContractSignatureCode(input: {
  email: string;
  code: string;
  contractNumber: string;
  amountLabel: string;
  expiresAt: Date;
  expiresAtLabel: string;
}): Promise<void> {
  if (!notificationEmailConfigured()) throw new ContractCodeEmailUnavailable();

  await sendTemplateEmail({
    template: "contract-signature-code",
    props: {
      code: input.code,
      contractNumber: input.contractNumber,
      amountLabel: input.amountLabel,
      expiresAtLabel: input.expiresAtLabel,
    },
    to: input.email,
    // A contract number is Cyrillic ("ДГ-…"); Nightmail accepts only
    // printable ASCII in an idempotency key, so hash the whole value.
    idempotencyKey: idempotencyKey(
      "contract-code",
      input.contractNumber + ":" + input.expiresAt.toISOString(),
    ),
  });
}
