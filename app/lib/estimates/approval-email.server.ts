import { appLink } from "../auth/urls";
import { getEntitlements } from "../billing/entitlement.server";
import { idempotencyKey } from "../email/idempotency.server";
import { uploadEmailAttachment } from "../email/nightmail.server";
import { sendTemplateEmail } from "../email/send-template.server";
import { formatRuDate } from "../utils/dates";
import { pdfAccessFromEntitlements } from "./pdf-access";
import { buildEstimatePdfView, estimatePdfFilename } from "./pdf-view";
import { renderEstimatePdf } from "./pdf.server";
import { revisionSnapshotToPdfSource } from "./revisions";
import type { EstimateRevisionSnapshot } from "./revisions";

/**
 * The customer's copy of an approved estimate. This module is imported only
 * when an approval actually has an address and the mailer is configured, so
 * the PDF renderer never loads on an ordinary approval without email.
 *
 * The file is attached when Nightmail accepts the upload and the template also
 * carries the public revision URL, so a failed upload still sends a usable
 * message. Approval never depends on either step: the caller catches every
 * error and keeps the recorded evidence.
 */

export type SendApprovalCopyInput = {
  userId: string;
  approvalId: string;
  estimateId: string;
  estimateTitle: string;
  amountLabel: string;
  customerName: string;
  customerEmail: string;
  revisionId: string;
  revisionNumber: number;
  snapshot: EstimateRevisionSnapshot;
  shareToken: string;
  approvedAt: Date;
};

function log(level: "warn" | "info", event: string, details: object) {
  console[level](
    JSON.stringify({
      scope: "estimate-approval",
      event,
      at: new Date().toISOString(),
      ...details,
    }),
  );
}

export async function sendApprovalCopyEmail(
  input: SendApprovalCopyInput,
): Promise<{ pdfAttached: boolean }> {
  const [profile, entitlements] = await Promise.all([
    import("../profile/profile.server").then((module) =>
      module.getProfileForUser(input.userId),
    ),
    getEntitlements(input.userId),
  ]);
  const document = revisionSnapshotToPdfSource(input.snapshot);
  const view = buildEstimatePdfView(
    document,
    profile,
    pdfAccessFromEntitlements(entitlements),
    { approvedAt: input.approvedAt },
  );
  const buffer = await renderEstimatePdf(view);
  const pdfUrl = appLink(
    "/s/" +
      input.shareToken +
      "/pdf?revision=" +
      encodeURIComponent(input.revisionId),
  );
  let attachments: string[] = [];
  let pdfAttached = false;

  try {
    const uploaded = await uploadEmailAttachment({
      filename: estimatePdfFilename(document),
      contentType: "application/pdf",
      bytes: buffer,
      idempotencyKey: idempotencyKey("estimate-approval-pdf", input.approvalId),
    });

    attachments = [uploaded.id];
    pdfAttached = true;
  } catch (error) {
    // The message still carries the revision link; only the attachment failed.
    log("warn", "approval.pdf_upload_failed", {
      approvalId: input.approvalId,
      reason: error instanceof Error ? error.name : "unknown",
    });
  }

  await sendTemplateEmail({
    template: "estimate-approved-customer",
    to: input.customerEmail,
    idempotencyKey: idempotencyKey("estimate-approval", input.approvalId),
    attachments,
    props: {
      name: input.customerName,
      estimateTitle: input.estimateTitle,
      amountLabel: input.amountLabel,
      contractorName: profile?.displayName?.trim() || undefined,
      approvedAt: formatRuDate(input.approvedAt),
      revisionNumber: input.revisionNumber,
      pdfUrl,
      pdfAttached,
    },
  });

  log("info", "approval.copy_sent", {
    approvalId: input.approvalId,
    pdfAttached,
  });

  return { pdfAttached };
}
