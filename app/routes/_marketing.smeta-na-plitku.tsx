import type { Route } from "./+types/_marketing.smeta-na-plitku";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaPlitku } from "../content/guides/smeta-na-plitku";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-plitku") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaPlitku }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaPlitku,
      }),
    },
  ];
}

export default function SmetaNaPlitkuPage() {
  return (
    <GuidePage guide={smetaNaPlitku}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
