import type { Route } from "./+types/_marketing.smeta-na-shtukaturku";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaShtukaturku } from "../content/guides/smeta-na-shtukaturku";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-shtukaturku") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaShtukaturku }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaShtukaturku,
      }),
    },
  ];
}

export default function SmetaNaShtukaturkuPage() {
  return (
    <GuidePage guide={smetaNaShtukaturku}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
