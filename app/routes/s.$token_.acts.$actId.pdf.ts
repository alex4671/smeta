import type { Route } from "./+types/s.$token_.acts.$actId.pdf";
import { actPdfFilename, buildActPdfView } from "../lib/acts/act";
import { renderActPdf } from "../lib/acts/act-pdf.server";
import { getActForEstimate } from "../lib/acts/acts.server";
import { consumeShareRateLimit } from "../lib/auth/rate-limit.server";
import { appLink } from "../lib/auth/urls";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import { pdfContentDisposition } from "../lib/estimates/pdf-view";
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { resolveShareLink } from "../lib/estimates/share-token.server";
import { resolveLocale } from "../lib/i18n/locale";
import { getProfileForUser } from "../lib/profile/profile.server";

/**
 * The act PDF behind a share link. The token is the credential, and the act
 * must belong to the estimate the link points at; an unknown, revoked or
 * foreign act is the same 404. The file is generated per request and never
 * cached, so revocation takes effect immediately.
 */

const SHARE_PDF_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

function notFound(): never {
  throw new Response("Акт не найден", {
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

  const row = await getActForEstimate(share.estimateId, params.actId);

  if (!row) notFound();

  const [profile, entitlements] = await Promise.all([
    getProfileForUser(share.userId),
    getEntitlements(share.userId),
  ]);
  // The customer already holds this token, so the QR is the same address even
  // for a legacy hash-only link: a re-downloaded act keeps one living page.
  const shareUrl = appLink("/s/" + params.token);
  const view = buildActPdfView(
    row,
    profile,
    { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) },
    pdfAccessFromEntitlements(entitlements),
    locale,
  );

  if (!view) notFound();

  const buffer = await renderActPdf(view);
  const filename = actPdfFilename(
    {
      number: row.number,
      documentDate: row.documentDate,
    },
    locale,
  );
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
