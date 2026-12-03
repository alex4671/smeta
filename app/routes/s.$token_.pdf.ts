import type { Route } from "./+types/s.$token_.pdf";
import { consumeShareRateLimit } from "../lib/auth/rate-limit.server";
import { resolveLocale } from "../lib/i18n/locale";
import { appLink } from "../lib/auth/urls";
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
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { resolveShareLink } from "../lib/estimates/share-token.server";
import { getProfileForUser } from "../lib/profile/profile.server";

/**
 * The PDF behind a share link. It is a resource route outside the app shell:
 * the token is the credential, the owner is read from the link row, and an
 * unknown or revoked token is the same 404. The file is generated per request
 * and never cached, so revocation and edits take effect immediately.
 *
 * The filename rule and the view model are shared with the authenticated PDF;
 * only the access check differs.
 */

const SHARE_PDF_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: SHARE_PDF_HEADERS,
  });
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return new Response("Слишком много запросов. Попробуйте позже.", {
    status: 429,
    headers: {
      ...SHARE_PDF_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Retry-After": String(Math.max(1, retryAfterSeconds)),
    },
  });
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const locale = resolveLocale(request);
  const limit = consumeShareRateLimit("pdf", request, params.token);

  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const share = await resolveShareLink(params.token);

  if (!share) notFound();

  const estimate = await getEstimateForUser(share.userId, share.estimateId);

  if (!estimate) notFound();

  const revisionId = new URL(request.url).searchParams.get("revision");
  const latestRevision = await getLatestEstimateRevisionRow(share.estimateId);
  const latestApproved = await getLatestApprovedApproval(
    share.userId,
    share.estimateId,
  );
  let document: PdfEstimateSource = estimate;
  let approvalForView = null;

  if (revisionId) {
    const revision = await getEstimateRevisionForUser(
      share.userId,
      share.estimateId,
      revisionId,
    );

    if (!revision) notFound();

    document = revisionSnapshotToPdfSource(revision.snapshot);
    approvalForView = await getApprovedApprovalForRevision(
      share.userId,
      share.estimateId,
      revisionId,
    );
  } else if (
    latestApproved &&
    latestApproved.revisionId === latestRevision?.id
  ) {
    approvalForView = latestApproved;
  }

  const profile = await getProfileForUser(share.userId);
  const entitlements = await getEntitlements(share.userId);
  // The customer already holds this token, so the QR is the same address even
  // for a legacy hash-only link: a re-downloaded copy keeps one living page.
  const shareUrl = appLink("/s/" + params.token);
  const view = buildEstimatePdfView(
    document,
    profile,
    pdfAccessFromEntitlements(entitlements),
    approvalForView?.approvedAt
      ? { approvedAt: approvalForView.approvedAt }
      : null,
    { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) },
    locale,
  );
  const buffer = await renderEstimatePdf(view);
  const filename = estimatePdfFilename(document, locale);

  const headers = {
    ...SHARE_PDF_HEADERS,
    "Content-Type": "application/pdf",
    "Content-Disposition": pdfContentDisposition(filename),
    "Content-Length": String(buffer.byteLength),
  };

  if (method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  return new Response(new Uint8Array(buffer), { status: 200, headers });
}
