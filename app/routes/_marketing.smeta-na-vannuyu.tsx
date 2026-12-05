import type { Route } from "./+types/_marketing.smeta-na-vannuyu";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaVannuyu } from "../content/guides/smeta-na-vannuyu";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-vannuyu") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaVannuyu }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaVannuyu,
      }),
    },
  ];
}

export default function SmetaNaVannuyuPage() {
  return (
    <GuidePage guide={smetaNaVannuyu}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
