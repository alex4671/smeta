import { Stack } from "@mantine/core";
import { data, redirect } from "react-router";

import type { Route } from "./+types/_marketing.demo";
import { DemoEditor } from "../components/demo/DemoEditor";
import { MarketingRoot } from "../components/marketing/MarketingShell";
import { SiteFooter } from "../components/SiteFooter";
import { optionalSession } from "../lib/auth/session.server";
import { createDemoDraft, parseDemoDraft } from "../lib/demo/draft";
import { createEstimateFromDemoDraft } from "../lib/demo/estimates.server";
import { EstimateLimitError } from "../lib/estimates/estimate-access.server";
import { isSameOriginRequest } from "../lib/security/same-origin.server";
import { canonicalUrl } from "../lib/seo/origin.server";

const LIMIT_MESSAGE = "На бесплатном тарифе можно создать до трёх смет.";

export function meta({ loaderData }: Route.MetaArgs) {
  const url = loaderData?.canonicalUrl;
  const title = "Демо-редактор сметы – Смета";
  const description =
    "Попробуйте редактор сметы без регистрации: реквизиты, позиции, количество, цены и итог.";

  return [
    { title },
    { name: "description", content: description },
    { name: "robots", content: "index, follow" },
    ...(url ? [{ tagName: "link", rel: "canonical", href: url }] : []),
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Смета" },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    ...(url ? [{ property: "og:url", content: url }] : []),
    { name: "twitter:card", content: "summary" },
  ];
}

/**
 * The public demo is a document, not a resource: every edit lives in the
 * visitor's browser, and this loader only decides whether the conversion
 * actions save straight into the account or open the sign-up form.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const session = await optionalSession(request);

  return {
    signedIn: session !== null,
    initialDraft: createDemoDraft(),
    canonicalUrl: canonicalUrl(request, "/demo"),
  };
}

/**
 * The only write path out of the demo. It refuses before parsing anything when
 * there is no session, so an anonymous visitor cannot create an estimate row
 * even with a hand-written POST. A signed-in visitor's payload is re-validated
 * and written through the ordinary free-limit transaction.
 */
export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();

  if (formData.get("intent") !== "save-demo") {
    return data({ ok: false, error: "Неизвестное действие." }, { status: 400 });
  }

  if (!isSameOriginRequest(request)) {
    return data({ ok: false, error: "Запрос отклонён." }, { status: 403 });
  }

  const session = await optionalSession(request);

  if (!session) {
    throw redirect("/signup?demo=1");
  }

  const parsed = parseDemoDraft(formData.get("payload"));

  if (!parsed.ok) {
    return data({ ok: false, error: parsed.error }, { status: 400 });
  }

  try {
    const estimateId = await createEstimateFromDemoDraft(
      session.user.id,
      parsed.draft,
    );

    return data({ ok: true as const, estimateId });
  } catch (error) {
    if (error instanceof EstimateLimitError) {
      return data({ ok: false, error: LIMIT_MESSAGE }, { status: 402 });
    }

    throw error;
  }
}

export default function Demo({ loaderData }: Route.ComponentProps) {
  return (
    <MarketingRoot>
      <Stack gap={0} style={{ minHeight: "100vh" }}>
        <main id="main-content">
          <DemoEditor
            initialDraft={loaderData.initialDraft}
            signedIn={loaderData.signedIn}
          />
        </main>
        <SiteFooter />
      </Stack>
    </MarketingRoot>
  );
}
