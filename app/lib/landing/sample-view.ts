import { buildEstimatePdfView } from "../estimates/pdf-view";
import {
  LANDING_SAMPLE_ESTIMATE,
  LANDING_SAMPLE_PROFILE,
} from "./sample-estimate";

/**
 * One view model for the sample: the committed PDF and the hero preview are
 * built from it, so the numbers on the landing always match the file.
 */
export function buildLandingSampleView() {
  return buildEstimatePdfView(LANDING_SAMPLE_ESTIMATE, LANDING_SAMPLE_PROFILE, {
    pro: true,
  });
}
