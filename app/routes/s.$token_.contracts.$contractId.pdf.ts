import type { Route } from "./+types/s.$token_.contracts.$contractId.pdf";
import { consumeShareRateLimit } from "../lib/auth/rate-limit.server";
import { appLink } from "../lib/auth/urls";
import { loadBrand } from "../lib/brand/brand-settings.server";
import { contractPdfFilename } from "../lib/contracts/contract";
import { renderContractPdf } from "../lib/contracts/contract-pdf.server";
import { buildContractPdfView } from "../lib/contracts/contract-pdf-view";
import { getContractForEstimate } from "../lib/contracts/contract.server";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import { pdfContentDisposition } from "../lib/estimates/pdf-view";
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { resolveShareLink } from "../lib/estimates/share-token.server";

/**
 * The contract PDF behind a share link. The token is the credential, and the
 * contract must belong to the estimate the link points at; an unknown, revoked
 * or foreign contract is the same 404. The file is generated per request and
 * never cached, so revocation takes effect immediately.
 */

const SHARE_PDF_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

function notFound(): never {
  throw new Response("Договор не найден", {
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

  const limit = consumeShareRateLimit("pdf", request, params.token);

  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const share = await resolveShareLink(params.token);

  if (!share) notFound();

  const row = await getContractForEstimate(share.estimateId, params.contractId);

  if (!row) notFound();

  const brand = await loadBrand(share.userId);
  const shareUrl = appLink("/s/" + params.token);
  const view = buildContractPdfView(
    row,
    { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) },
    pdfAccessFromEntitlements(brand.entitlements),
    brand.view,
  );

  if (!view) notFound();

  const buffer = await renderContractPdf(view);
  const filename = contractPdfFilename({
    number: row.number,
    documentDate: row.documentDate,
  });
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
