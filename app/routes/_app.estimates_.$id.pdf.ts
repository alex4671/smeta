import type { Route } from "./+types/_app.estimates_.$id.pdf";
import { appLink } from "../lib/auth/urls";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import {
  getApprovedApprovalForRevision,
  getLatestApprovedApproval,
} from "../lib/estimates/approval.server";
import { getEstimateForUser } from "../lib/estimates/estimates.server";
import {
  getEstimateRevisionForUser,
  getLatestEstimateRevisionRow,
} from "../lib/estimates/revisions.server";
import { revisionSnapshotToPdfSource } from "../lib/estimates/revisions";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import {
  buildEstimatePdfView,
  estimatePdfFilename,
  pdfContentDisposition,
  type PdfEstimateSource,
} from "../lib/estimates/pdf-view";
import { renderEstimatePdf } from "../lib/estimates/pdf.server";
import { getActiveShareLink } from "../lib/estimates/share-token.server";
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { markPdfDownloaded } from "../lib/onboarding/onboarding.server";
import { resolveLocale } from "../lib/i18n/locale";
import { getProfileForUser } from "../lib/profile/profile.server";

/**
 * The PDF is a resource route, so it answers with the file itself rather than
 * a document. It inherits the authenticated shell's middleware and then checks
 * ownership in the domain module: a missing estimate and somebody else's
 * estimate are both 404.
 *
 * The file is generated per request and never cached, because an edit must be
 * visible on the next download.
 */
export async function loader({ request, params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const locale = resolveLocale(request);
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const estimate = await getEstimateForUser(user.id, params.id);

  if (!estimate) {
    throw new Response("Смета не найдена", {
      status: 404,
      statusText: "Not Found",
    });
  }

  // ?revision=<id> renders the immutable snapshot instead of the live rows.
  // This is the seam the approval record uses; the access check is the same.
  const revisionId = new URL(request.url).searchParams.get("revision");
  const latestRevision = await getLatestEstimateRevisionRow(params.id);
  const latestApproved = await getLatestApprovedApproval(user.id, params.id);
  let document: PdfEstimateSource = estimate;
  let approvalForView = null;

  if (revisionId) {
    const revision = await getEstimateRevisionForUser(
      user.id,
      params.id,
      revisionId,
    );

    if (!revision) {
      throw new Response("Версия не найдена", {
        status: 404,
        statusText: "Not Found",
      });
    }

    document = revisionSnapshotToPdfSource(revision.snapshot);
    approvalForView = await getApprovedApprovalForRevision(
      user.id,
      params.id,
      revisionId,
    );
  } else if (
    latestApproved &&
    latestApproved.revisionId === latestRevision?.id
  ) {
    approvalForView = latestApproved;
  }

  const profile = await getProfileForUser(user.id);
  const entitlements = await getEntitlements(user.id);

  // The link row gives the same token back after a restart, so the QR in a
  // re-downloaded PDF points at the same living page. A legacy hash-only row
  // has no token to rebuild: the document says so instead of inventing one.
  const activeLink = await getActiveShareLink(params.id);
  const shareUrl = activeLink?.token ? appLink("/s/" + activeLink.token) : null;
  const share = shareUrl
    ? { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) }
    : null;

  const view = buildEstimatePdfView(
    document,
    profile,
    pdfAccessFromEntitlements(entitlements),
    approvalForView?.approvedAt
      ? { approvedAt: approvalForView.approvedAt }
      : null,
    share,
    locale,
  );
  const buffer = await renderEstimatePdf(view);
  const filename = estimatePdfFilename(document, locale);

  if (method !== "HEAD") {
    await markPdfDownloaded(user.id);
  }

  const headers = {
    "Content-Type": "application/pdf",
    "Content-Disposition": pdfContentDisposition(filename),
    "Content-Length": String(buffer.byteLength),
    "Cache-Control": "private, no-store",
  };

  if (method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  return new Response(new Uint8Array(buffer), { status: 200, headers });
}
