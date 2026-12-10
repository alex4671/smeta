import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "./styles/fonts.css";
import "./styles/app.css";

// The same hashed file the font stylesheet references. Preloading it from the
// head starts the download before the stylesheet is parsed, which is what keeps
// Figtree from arriving after the first paint on a cold load.
import figtreeLatin from "@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url";

import {
  Button,
  ColorSchemeScript,
  Container,
  Group,
  MantineProvider,
  mantineHtmlProps,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import {
  Links,
  Meta,
  Link,
  Outlet,
  Scripts,
  ScrollRestoration,
  useMatches,
  useRouteLoaderData,
} from "react-router";

import type { Route } from "./+types/root";
import { MarketingShell } from "./components/marketing/MarketingShell";
import { isLocale, LOCALE_TAGS } from "./lib/i18n/locale";
import { applySecurityHeaders } from "./lib/security/headers";
import { createNonce, nonceContext } from "./lib/security/nonce";
import { trailingSlashRedirectUrl } from "./lib/seo/trailing-slash";
import { getErrorDetails } from "./lib/utils/errors";
import { theme } from "./styles/theme";

/**
 * One nonce per request. The middleware puts it in the request context so the
 * root loader can hand it to Mantine's inline script, and the server entry
 * reads it from the same context for the policy and React Router's scripts.
 */
export function loader({ context }: Route.LoaderArgs) {
  // Verification tokens are public: they are rendered into <head> so Yandex
  // Webmaster and Google Search Console can confirm the site. They are never
  // secrets and must not be treated like API keys.
  return {
    nonce: context.get(nonceContext),
    yandexVerification: process.env.YANDEX_VERIFICATION?.trim() || null,
    googleVerification: process.env.GOOGLE_SITE_VERIFICATION?.trim() || null,
  };
}

const FORM_METHODS = new Set(["POST", "PUT", "PATCH"]);
const FORM_CONTENT_TYPE =
  /^(?:application\/x-www-form-urlencoded|multipart\/form-data)\b/i;

/**
 * Document actions read `request.formData()`, which throws on any other
 * content type and would otherwise surface as a 500 with a stack. The API is
 * exempt because its resource routes parse JSON themselves; a method that is
 * not a form submission at all (GET, HEAD, OPTIONS, DELETE) is left to the
 * router.
 */
function isFormSubmission(request: Request): boolean {
  const pathname = new URL(request.url).pathname;

  if (pathname === "/api" || pathname.startsWith("/api/")) return true;
  if (!FORM_METHODS.has(request.method.toUpperCase())) return true;

  return FORM_CONTENT_TYPE.test(
    request.headers.get("content-type")?.toLowerCase() ?? "",
  );
}

/**
 * Server middleware runs for document requests and for server data requests.
 * The response headers are set on the way out so every route, including the
 * health probe, carries them.
 */
export const middleware: Route.MiddlewareFunction[] = [
  async ({ context, request }, next) => {
    context.set(nonceContext, createNonce());

    // /ceny/ and /ceny are one document. A permanent redirect keeps crawlers
    // out of duplicate URLs; .well-known proofs and static files are exempt.
    const trailingSlash = trailingSlashRedirectUrl(request);

    if (trailingSlash) {
      const response = new Response(null, {
        status: 301,
        headers: { Location: trailingSlash.toString() },
      });

      applySecurityHeaders(response.headers, {
        https: new URL(request.url).protocol === "https:",
      });

      return response;
    }

    if (!isFormSubmission(request)) {
      const response = new Response("Ожидается форма.", {
        status: 400,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });

      applySecurityHeaders(response.headers, {
        https: new URL(request.url).protocol === "https:",
      });

      return response;
    }

    const response = await next();

    applySecurityHeaders(response.headers, {
      https: new URL(request.url).protocol === "https:",
    });

    return response;
  },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const data = useRouteLoaderData<typeof loader>("root");
  const nonce = data?.nonce ?? undefined;
  // The public page is the one place where the document language can differ
  // from the owner's Russian interface; its loader exposes the locale.
  const publicLocale = (useMatches() as Array<{ loaderData?: unknown }>).find(
    (match) => {
      const matchData = match.loaderData;

      return (
        matchData !== null &&
        matchData !== undefined &&
        typeof matchData === "object" &&
        "locale" in matchData
      );
    },
  )?.loaderData as { locale?: unknown } | undefined;
  const htmlLang = isLocale(publicLocale?.locale)
    ? LOCALE_TAGS[publicLocale.locale]
    : "ru";

  return (
    <html lang={htmlLang} {...mantineHtmlProps}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#0f172a" />
        {data?.yandexVerification ? (
          <meta name="yandex-verification" content={data.yandexVerification} />
        ) : null}
        {data?.googleVerification ? (
          <meta
            name="google-site-verification"
            content={data.googleVerification}
          />
        ) : null}
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <link
          rel="preload"
          href={figtreeLatin}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
          fetchPriority="high"
        />
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: 'document.documentElement.classList.add("js")',
          }}
        />
        <ColorSchemeScript nonce={nonce} />
        <Meta />
        <Links />
      </head>
      <body>
        <MantineProvider theme={theme}>
          {children}
          <Notifications position="top-center" />
        </MantineProvider>
        <ScrollRestoration />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { message, details, stack } = getErrorDetails(error, {
    dev: import.meta.env.DEV,
  });

  return (
    <MarketingShell>
      <title>{message + " – Смета"}</title>
      <Container size="md" py={{ base: 48, sm: 96 }}>
        <Stack gap="md" align="flex-start">
          <Text
            fw={700}
            size="sm"
            c="dimmed"
            style={{ letterSpacing: "0.12em" }}
          >
            404
          </Text>
          <Title order={1}>{message}</Title>
          <Text c="dimmed">{details}</Text>
          <Text size="sm" c="dimmed">
            Если это ссылка заказчика, попросите исполнителя отправить новую.
          </Text>
          <Group gap="sm" mt="sm">
            <Button component={Link} to="/" variant="filled" color="dark">
              На главную
            </Button>
            <Button component={Link} to="/audit" variant="default">
              Проверить смету
            </Button>
          </Group>
          {stack && (
            <pre style={{ overflowX: "auto", maxWidth: "100%" }}>
              <code>{stack}</code>
            </pre>
          )}
        </Stack>
      </Container>
    </MarketingShell>
  );
}
