import { redirect } from "react-router";

import type { Route } from "./+types/_index";
import { LandingPage } from "../components/landing/LandingPage";
import type { LandingData, LandingExample } from "../components/landing/types";
import { optionalSession } from "../lib/auth/session.server";
import { findVerifiedBrandByHost } from "../lib/brand/brand-settings.server";
import { normalizeHost } from "../lib/brand/domain";
import { getPageForUser } from "../lib/brigade/brigade.server";
import { billingConfig } from "../lib/billing/config.server";
import { planTiers } from "../lib/billing/plans.server";
import { landingJsonLd, landingMeta } from "../lib/landing/meta";
import { buildLandingPricing } from "../lib/landing/pricing";
import { buildLandingSampleView } from "../lib/landing/sample-view";
import { canonicalUrl } from "../lib/seo/origin.server";

export async function loader({ request }: Route.LoaderArgs) {
  // A verified custom domain opens the owner's public page instead of the
  // marketing site. The Host header is the only input; there is no wildcard
  // DNS automation, and a downgraded owner stops matching on the next request.
  const host = normalizeHost(
    request.headers.get("host") ?? new URL(request.url).host,
  );
  const custom = await findVerifiedBrandByHost(host);

  if (custom) {
    const page = await getPageForUser(custom.userId);

    if (page?.enabled) throw redirect("/b/" + page.slug);
  }

  const session = await optionalSession(request);
  const sample = buildLandingSampleView();
  const config = billingConfig();
  const pricing = buildLandingPricing(
    planTiers({ annualEnabled: config.annualEnabled }),
  );

  const example: LandingExample = {
    title: sample.title,
    number: sample.number,
    date: sample.documentDateLabel,
    validUntil: sample.validUntilLabel,
    contractor: sample.contractor.name,
    contractorPhone: sample.contractor.phone,
    total: sample.totalLabel,
    rows: sample.sections
      .flatMap((section) => section.items)
      .slice(0, 5)
      .map((item) => ({ label: item.name, value: item.totalLabel })),
  };

  return {
    signedIn: session !== null,
    canonicalUrl: canonicalUrl(request, "/"),
    example,
    pricing,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const url = loaderData?.canonicalUrl;
  const faq = faqEntries({
    annualEnabled: loaderData?.pricing.annualEnabled ?? false,
  });

  return [
    ...landingMeta({ url }),
    ...(url && loaderData
      ? landingJsonLd({
          url,
          offers: loaderData.pricing.cards.map((card) => ({
            name: card.name,
            priceMinor: card.priceMinor,
          })),
          faq,
        })
      : []),
  ];
}

export function faqEntries({ annualEnabled }: { annualEnabled: boolean }) {
  return [
    {
      question: "Сколько стоит и что входит в бесплатный тариф?",
      answer:
        "Бесплатно — три сметы, полный редактор, PDF с подписью сервиса, ссылка заказчику и 3 ИИ-черновика. Карта не нужна. Дальше — «Старт» за 690 ₽, «Про» за 1 490 ₽, «Бригада» за 2 990 ₽ и «Бизнес» за 6 990 ₽ в месяц; что входит, видно в таблице выше.",
    },
    ...(annualEnabled
      ? [
          {
            question: "Как считается годовая оплата?",
            answer:
              "Год — это 12 месяцев со скидкой 15%. Точная сумма указана в карточке тарифа, и именно она списывается при оплате. Например, «Про» стоит 1 490 ₽ в месяц или 15 198 ₽ за год.",
          },
        ]
      : []),
    {
      question: "Что заказчик увидит по ссылке?",
      answer:
        "Публичную страницу сметы: состав работ, количество, цены и итог. Заказчику не нужна регистрация или приложение. Он может скачать PDF и позвонить, а на «Про» — ещё и согласовать смету. Страница закрыта от поисковых систем, а ссылку можно отозвать.",
    },
    {
      question: "Как проходит согласование?",
      answer:
        "На тарифе «Про» и выше. Заказчик указывает имя и телефон, подтверждает согласие на обработку данных и нажимает «Согласовать смету». Вы видите дату, имя, телефон, версию сметы и получаете уведомление. Если что-то не подходит, заказчик может задать вопрос или отклонить смету с причиной.",
    },
    {
      question: "Можно ли принимать оплату в сервисе?",
      answer:
        "Да. Вручную — аванс, этапы и остаток, способ оплаты и комментарий: сервис считает полученное, ожидаемое, просрочку и остаток долга. На тарифе «Про» и выше заказчик может оплатить этап или его часть по ссылке без регистрации, с автоматическим чеком.",
    },
    {
      question: "Как закрыть выполненные работы?",
      answer:
        "На тарифе «Про» и выше из выбранных позиций и фактических объёмов формируется акт за период: с процентом выполнения, подписями и PDF. Акт ссылается на версию сметы и не меняет её, а заказчик видит прогресс на публичной странице.",
    },
    {
      question: "Какие лимиты у ИИ?",
      answer:
        "На бесплатном тарифе — 3 ИИ-черновика в месяц, на платных — 50, 200, 500 и 1 500 по лестнице тарифов. ИИ берёт цены из вашего прайса, помечает результат как черновик и никогда не отправляет смету заказчику без вашего подтверждения.",
    },
    {
      question: "Где хранятся данные и кто их видит?",
      answer:
        "Данные хранятся в сервисе. Публичная страница открывается только по ссылке с токеном и не индексируется. Ссылку можно отозвать в любой момент. Свои данные можно выгрузить или удалить в разделе «Аккаунт»; мы не подключаем сторонние трекеры.",
    },
    {
      question: "Можно ли отменить подписку и вернуть деньги?",
      answer:
        "Подписку можно отменить в любой момент в разделе «Оплата». Доступ сохранится до конца оплаченного периода, скрытых списаний нет. Условия возврата — в публичной оферте и правилах возврата; неиспользованную часть периода можно вернуть.",
    },
    {
      question: "Нужна ли карта, чтобы попробовать демо?",
      answer:
        "Нет. Демо-редактор работает без регистрации и карты на предзаполненной смете. Можно менять реквизиты, количество и цены и сразу видеть итог. Сохранение, отправка и PDF требуют входа; демо сохранится в браузере и создастся в один клик.",
    },
  ];
}

export default function Landing({ loaderData }: Route.ComponentProps) {
  const data: LandingData = {
    signedIn: loaderData.signedIn,
    example: loaderData.example,
    pricing: loaderData.pricing,
    faq: faqEntries({ annualEnabled: loaderData.pricing.annualEnabled }),
  };

  return <LandingPage data={data} />;
}
