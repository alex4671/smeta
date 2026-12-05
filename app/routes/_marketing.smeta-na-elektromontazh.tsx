import type { Route } from "./+types/_marketing.smeta-na-elektromontazh";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaElektromontazh } from "../content/guides/smeta-na-elektromontazh";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-elektromontazh") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaElektromontazh }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaElektromontazh,
      }),
    },
  ];
}

export default function SmetaNaElektromontazhPage() {
  return (
    <GuidePage guide={smetaNaElektromontazh}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
