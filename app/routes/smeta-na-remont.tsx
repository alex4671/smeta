import type { Route } from "./+types/smeta-na-remont";
import { GuidePage } from "../components/content/GuidePage";
import { smetaNaRemont } from "../content/guides/smeta-na-remont";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-remont") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaRemont }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaRemont,
      }),
    },
  ];
}

export default function SmetaNaRemontPage() {
  return <GuidePage guide={smetaNaRemont} />;
}
