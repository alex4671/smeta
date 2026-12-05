import type { Route } from "./+types/_marketing.smeta-na-demontazh";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaDemontazh } from "../content/guides/smeta-na-demontazh";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-demontazh") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaDemontazh }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaDemontazh,
      }),
    },
  ];
}

export default function SmetaNaDemontazhPage() {
  return (
    <GuidePage guide={smetaNaDemontazh}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
