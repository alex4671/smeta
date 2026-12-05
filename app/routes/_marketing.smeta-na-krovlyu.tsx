import type { Route } from "./+types/_marketing.smeta-na-krovlyu";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaKrovlyu } from "../content/guides/smeta-na-krovlyu";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-krovlyu") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaKrovlyu }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaKrovlyu,
      }),
    },
  ];
}

export default function SmetaNaKrovlyuPage() {
  return (
    <GuidePage guide={smetaNaKrovlyu}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
