import type { Route } from "./+types/_marketing.smeta-na-otoplenie";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaOtoplenie } from "../content/guides/smeta-na-otoplenie";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-otoplenie") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaOtoplenie }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaOtoplenie,
      }),
    },
  ];
}

export default function SmetaNaOtopleniePage() {
  return (
    <GuidePage guide={smetaNaOtoplenie}>
      <WorkGuideLinks />
    </GuidePage>
  );
}
