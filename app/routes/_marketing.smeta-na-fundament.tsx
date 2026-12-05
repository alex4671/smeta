import type { Route } from "./+types/_marketing.smeta-na-fundament";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaFundament } from "../content/guides/smeta-na-fundament";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-fundament") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaFundament }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaFundament,
      }),
    },
  ];
}

export default function SmetaNaFundamentPage() {
  return (
    <GuidePage guide={smetaNaFundament}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
