import type { Route } from "./+types/_marketing.shablony.akt-vypolnennyh-rabot";
import { GuidePage } from "../components/content/GuidePage";
import { TemplateDownload } from "../components/content/TemplateDownload";
import { aktVypolnennyhRabot } from "../content/guides/akt-vypolnennyh-rabot";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/shablony/akt-vypolnennyh-rabot") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: aktVypolnennyhRabot }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: aktVypolnennyhRabot,
      }),
    },
  ];
}

export default function AktVypolnennyhRabotPage() {
  return (
    <GuidePage
      guide={aktVypolnennyhRabot}
      intro={
        <TemplateDownload
          title="Скачать шаблон акта"
          description="Два листа: «Акт» с объёмами по смете, фактически выполненными работами, авансом и остатком и «Инструкция». Формулы считают сумму и остаток."
          href="/templates/akt-vypolnennyh-rabot.xlsx"
          filename="akt-vypolnennyh-rabot.xlsx"
          extension=".xlsx"
          downloadLabel="Скачать шаблон акта"
        />
      }
    />
  );
}
