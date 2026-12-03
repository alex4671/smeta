/**
 * Serves /.well-known/assetlinks.json for the Android Trusted Web Activity.
 * A resource route: no component, the loader response is the body.
 *
 * The fingerprint is a deployment value (it identifies the release
 * certificate), so it comes from the environment rather than the repository.
 */
import { assetLinksResponse } from "../lib/mobile/assetlinks.server";

export function loader() {
  return assetLinksResponse();
}
