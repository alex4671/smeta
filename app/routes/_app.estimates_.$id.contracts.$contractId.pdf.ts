import type { Route } from "./+types/_app.estimates_.$id.contracts.$contractId.pdf";
import { appLink } from "../lib/auth/urls";
import { requireUser } from "../lib/auth/session.server";
import { loadBrand } from "../lib/brand/brand-settings.server";
import { contractPdfFilename } from "../lib/contracts/contract";
import { renderContractPdf } from "../lib/contracts/contract-pdf.server";
import { buildContractPdfView } from "../lib/contracts/contract-pdf-view";
import { getContractForUser } from "../lib/contracts/contract.server";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import { pdfContentDisposition } from "../lib/estimates/pdf-view";
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { getActiveShareLink } from "../lib/estimates/share-token.server";

/**
 * One contract as a file. Ownership is checked in the domain module, so a
 * missing contract and another user's contract are the same 404. The QR is
 * rebuilt from the active signed share link on every download, which keeps it
 * identical after a restart without storing a bearer token.
 */
export async function loader({ request, params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const method = request.method.toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const row = await getContractForUser(user.id, params.id, params.contractId);

  if (!row) {
    throw new Response("Договор не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const [brand, activeLink] = await Promise.all([
    loadBrand(user.id),
    getActiveShareLink(params.id),
  ]);
  const shareUrl = activeLink?.token ? appLink("/s/" + activeLink.token) : null;
  const share = shareUrl
    ? { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) }
    : null;
  const view = buildContractPdfView(
    row,
    share,
    pdfAccessFromEntitlements(brand.entitlements),
    brand.view,
  );

  if (!view) {
    throw new Response("Договор не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const buffer = await renderContractPdf(view);
  const filename = contractPdfFilename({
    number: row.number,
    documentDate: row.documentDate,
  });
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
