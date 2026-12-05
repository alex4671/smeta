import type { Route } from "./+types/_marketing.smeta-na-zabor";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaZabor } from "../content/guides/smeta-na-zabor";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-zabor") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaZabor }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaZabor,
      }),
    },
  ];
}

export default function SmetaNaZaborPage() {
  return (
    <GuidePage guide={smetaNaZabor}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
