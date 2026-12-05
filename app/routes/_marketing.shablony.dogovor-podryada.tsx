import type { Route } from "./+types/_marketing.shablony.dogovor-podryada";
import { GuidePage } from "../components/content/GuidePage";
import { TemplateDownload } from "../components/content/TemplateDownload";
import { dogovorPodryada } from "../content/guides/dogovor-podryada";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/shablony/dogovor-podryada") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: dogovorPodryada }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: dogovorPodryada,
      }),
    },
  ];
}

export default function DogovorPodryadaPage() {
  return (
    <GuidePage
      guide={dogovorPodryada}
      intro={
        <TemplateDownload
          title="Скачать шаблон договора"
          description="PDF на две страницы: стороны, предмет со ссылкой на смету, сроки, оплата, материалы, приёмка и подписи. Пустые поля заполняются от руки или в PDF-редакторе."
          href="/templates/dogovor-podryada.pdf"
          filename="dogovor-podryada.pdf"
          extension=".pdf"
          downloadLabel="Скачать договор"
        />
      }
    />
  );
}
