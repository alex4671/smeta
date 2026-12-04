import type { Route } from "./+types/robots[.]txt";
import { publicOrigin } from "../lib/seo/origin.server";

/**
 * The crawler rules for the public site. Private token pages and result pages
 * are closed here as well as with X-Robots-Tag; the sitemap is derived from the
 * same canonical origin as every other public URL.
 *
 * Host is deliberately absent: Yandex deprecated the directive and the main
 * mirror is configured in Webmaster.
 */
export function loader({ request }: Route.LoaderArgs) {
  const origin = publicOrigin(request);
  const body = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /s/",
    "Disallow: /audit/",
    "Disallow: /team/join/",
    "Disallow: /b/*/photos/",
    "Disallow: /verify-email",
    "Disallow: /forgot-password",
    "Disallow: /reset-password",
    "",
    "Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content&yclid&gclid&fbclid&from&ref /",
    "",
    "Sitemap: " + origin + "/sitemap.xml",
    "",
  ].join("\n");

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
