import type { Route } from "./+types/_marketing.sravnenie-programm-dlya-smet";
import { GuidePage } from "../components/content/GuidePage";
import { sravnenieProgramm } from "../content/guides/sravnenie-programm-dlya-smet";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return {
    url: canonicalUrl(request, "/sravnenie-programm-dlya-smet"),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: sravnenieProgramm }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: sravnenieProgramm,
      }),
    },
  ];
}

export default function SravnenieProgrammPage() {
  return <GuidePage guide={sravnenieProgramm} />;
}
