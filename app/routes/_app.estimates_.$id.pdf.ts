import type { Route } from "./+types/_app.estimates_.$id.pdf";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { getEstimateForUser } from "../lib/estimates/estimates.server";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import {
  buildEstimatePdfView,
  estimatePdfFilename,
  pdfContentDisposition,
} from "../lib/estimates/pdf-view";
import { renderEstimatePdf } from "../lib/estimates/pdf.server";
import { markPdfDownloaded } from "../lib/onboarding/onboarding.server";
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

  const profile = await getProfileForUser(user.id);
  const entitlements = await getEntitlements(user.id);
  const view = buildEstimatePdfView(
    estimate,
    profile,
    pdfAccessFromEntitlements(entitlements),
  );
  const buffer = await renderEstimatePdf(view);
  const filename = estimatePdfFilename(estimate);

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
