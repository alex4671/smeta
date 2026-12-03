import { appLink } from "../auth/urls";
import { getEntitlements } from "../billing/entitlement.server";
import { getLatestApprovedApproval } from "../estimates/approval.server";
import { getEstimateForUser } from "../estimates/estimates.server";
import { pdfAccessFromEntitlements } from "../estimates/pdf-access";
import {
  buildEstimatePdfView,
  estimatePdfFilename,
} from "../estimates/pdf-view";
import { renderEstimatePdf } from "../estimates/pdf.server";
import { qrPngDataUrl } from "../estimates/share-qr.server";
import { getActiveShareLink } from "../estimates/share-token.server";
import { getProfileForUser } from "../profile/profile.server";
import { telegramDocumentCaption } from "./commands";
import type { TelegramApi } from "./types";

/**
 * Render one owned estimate and hand the bytes to the bot. The document is
 * the same view model the public PDF uses, so the file the contractor forwards
 * cannot disagree with the link the customer opens. The QR appears only when
 * the estimate has an active, reproducible link; a legacy hash-only link has
 * no URL to print.
 *
 * The caller has already proved the chat belongs to userId and the estimate
 * belongs to userId; this function proves the estimate exists again and never
 * accepts an id from another account.
 */
export async function sendEstimatePdfToChat(input: {
  userId: string;
  estimateId: string;
  chatId: string;
  api: TelegramApi;
}): Promise<{ ok: boolean }> {
  const estimate = await getEstimateForUser(input.userId, input.estimateId);

  if (!estimate) return { ok: false };

  const [profile, entitlements, approval, share] = await Promise.all([
    getProfileForUser(input.userId),
    getEntitlements(input.userId),
    getLatestApprovedApproval(input.userId, input.estimateId),
    getActiveShareLink(input.estimateId),
  ]);
  const shareUrl = share?.token ? appLink("/s/" + share.token) : null;
  const view = buildEstimatePdfView(
    estimate,
    profile,
    pdfAccessFromEntitlements(entitlements),
    approval?.approvedAt ? { approvedAt: approval.approvedAt } : null,
    shareUrl ? { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) } : null,
  );
  const buffer = await renderEstimatePdf(view);

  await input.api.sendDocument({
    chatId: input.chatId,
    filename: estimatePdfFilename(estimate),
    content: buffer,
    caption: telegramDocumentCaption({
      title: estimate.title,
      totalLabel: view.totalLabel,
    }),
  });

  return { ok: true };
}
