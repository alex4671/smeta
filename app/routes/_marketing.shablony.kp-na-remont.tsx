import type { Route } from "./+types/_marketing.shablony.kp-na-remont";
import { GuidePage } from "../components/content/GuidePage";
import { TemplateDownload } from "../components/content/TemplateDownload";
import { kpNaRemont } from "../content/guides/kp-na-remont";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/shablony/kp-na-remont") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: kpNaRemont }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: kpNaRemont,
      }),
    },
  ];
}

export default function KpNaRemontPage() {
  return (
    <GuidePage
      guide={kpNaRemont}
      intro={
        <TemplateDownload
          title="Скачать шаблон КП"
          description="Одна книга, два листа: «КП» с работами, итогом и условиями и «Инструкция» с порядком заполнения. Открывается в Excel, Google Таблицах и LibreOffice."
          href="/templates/kp-na-remont.xlsx"
          filename="kp-na-remont.xlsx"
          extension=".xlsx"
          downloadLabel="Скачать шаблон КП"
        />
      }
    />
  );
}
