import type { Route } from "./+types/_app.estimates_.$id.invoices.$invoiceId.pdf";
import { appLink } from "../lib/auth/urls";
import { requireUser } from "../lib/auth/session.server";
import { brandPdfAssets } from "../lib/brand/brand";
import { loadBrand } from "../lib/brand/brand-settings.server";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import { pdfContentDisposition } from "../lib/estimates/pdf-view";
import { getActiveShareLink } from "../lib/estimates/share-token.server";
import { resolveLocale } from "../lib/i18n/locale";
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { invoicePdfFilename } from "../lib/invoices/invoice";
import { buildInvoicePdfView } from "../lib/invoices/invoice-pdf-view";
import { renderInvoicePdf } from "../lib/invoices/invoice-pdf.server";
import { getInvoiceForUser } from "../lib/invoices/invoices.server";

/**
 * One invoice as a file. Ownership is checked in the domain module, so a
 * missing invoice and another user’s invoice are the same 404. The QR is
 * rebuilt from the active signed share link on every download, which keeps it
 * identical after a restart without storing a bearer token.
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

  const row = await getInvoiceForUser(user.id, params.id, params.invoiceId);

  if (!row) {
    throw new Response("Счёт не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const activeLink = await getActiveShareLink(params.id);
  const shareUrl = activeLink?.token ? appLink("/s/" + activeLink.token) : null;
  const share = shareUrl
    ? { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) }
    : null;
  const brand = await loadBrand(user.id);
  const view = buildInvoicePdfView(
    row,
    share,
    pdfAccessFromEntitlements(brand.entitlements),
    locale,
    brandPdfAssets(brand.view),
  );

  if (!view) {
    throw new Response("Счёт не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const buffer = await renderInvoicePdf(view);
  const filename = invoicePdfFilename(
    {
      number: row.number,
      documentDate: row.documentDate,
    },
    locale,
  );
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
