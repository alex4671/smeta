import type { Route } from "./+types/_app.estimates_.$id.acts.$actId.pdf";
import { appLink } from "../lib/auth/urls";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { actPdfFilename, buildActPdfView } from "../lib/acts/act";
import { renderActPdf } from "../lib/acts/act-pdf.server";
import { getActForUser } from "../lib/acts/acts.server";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import { pdfContentDisposition } from "../lib/estimates/pdf-view";
import { resolveLocale } from "../lib/i18n/locale";
import { qrPngDataUrl } from "../lib/estimates/share-qr.server";
import { getActiveShareLink } from "../lib/estimates/share-token.server";
import { getProfileForUser } from "../lib/profile/profile.server";

/**
 * One act as a file. Ownership is checked in the domain module, so a missing
 * act and another user's act are the same 404. The QR is rebuilt from the
 * active signed share link on every download, which keeps it identical after a
 * restart without storing a bearer token.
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

  const row = await getActForUser(user.id, params.id, params.actId);

  if (!row) {
    throw new Response("Акт не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const [profile, entitlements, activeLink] = await Promise.all([
    getProfileForUser(user.id),
    getEntitlements(user.id),
    getActiveShareLink(params.id),
  ]);
  const shareUrl = activeLink?.token ? appLink("/s/" + activeLink.token) : null;
  const share = shareUrl
    ? { url: shareUrl, qrDataUrl: qrPngDataUrl(shareUrl) }
    : null;
  const view = buildActPdfView(
    row,
    profile,
    share,
    pdfAccessFromEntitlements(entitlements),
    locale,
  );

  if (!view) {
    throw new Response("Акт не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const buffer = await renderActPdf(view);
  const filename = actPdfFilename(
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
