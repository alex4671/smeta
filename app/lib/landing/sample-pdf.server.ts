import { renderEstimatePdf } from "../estimates/pdf.server";
import { buildLandingSampleView } from "./sample-view";

/**
 * Where the committed sample lives, relative to the repository root. Keeping
 * the path here lets the generator and any check agree on one file name.
 */
export const LANDING_SAMPLE_PDF_PATH = "public/smeta-sample.pdf";

/**
 * Render the landing sample with the real pipeline. The view model marks the
 * document as Pro, so the sample shows the clean PDF a paying user sends
 * without the free tier's service attribution.
 */
export function renderLandingSamplePdf(): Promise<Buffer> {
  return renderEstimatePdf(buildLandingSampleView());
}
