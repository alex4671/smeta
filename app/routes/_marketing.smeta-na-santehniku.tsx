import type { Route } from "./+types/_marketing.smeta-na-santehniku";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaSantehniku } from "../content/guides/smeta-na-santehniku";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-santehniku") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaSantehniku }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaSantehniku,
      }),
    },
  ];
}

export default function SmetaNaSantehnikuPage() {
  return (
    <GuidePage guide={smetaNaSantehniku}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
