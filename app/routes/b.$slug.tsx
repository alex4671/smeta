import {
  Alert,
  Anchor,
  Button,
  Container,
  Divider,
  Group,
  Image,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form } from "react-router";

import type { Route } from "./+types/b.$slug";
import { optionalSession } from "../lib/auth/session.server";
import { SERVICE_ATTRIBUTION } from "../lib/estimates/pdf-view";
import {
  consumeBrigadeRateLimit,
  rateLimitMessage,
} from "../lib/auth/rate-limit.server";
import {
  buildPublicBrigadeView,
  createBrigadeLead,
  resolveBrigadeBySlug,
  type PublicBrigadeView,
} from "../lib/brigade/brigade.server";
import {
  isSpamTrapFilled,
  parseLeadInput,
  SPAM_TRAP_FIELD,
} from "../lib/brigade/inputs";
import { isSameOriginRequest } from "../lib/security/same-origin.server";
import { publicOrigin } from "../lib/seo/origin.server";

/**
 * The public brigade page. A slug is the only address; the owner switches the
 * page on, the entitlement is checked on the server, and a disabled page is
 * the same 404 as one that never existed. The owner may preview a disabled
 * page with ?preview=1, and that render is always noindex.
 *
 * The lead form is the page's only write. It checks the method, the origin,
 * a per-visitor budget and the hidden trap before the domain parser runs.
 */

type LoaderData = {
  view: PublicBrigadeView;
  preview: boolean;
  indexable: boolean;
  canonicalUrl: string;
};

const NOINDEX_HEADERS = { "X-Robots-Tag": "noindex, nofollow" } as const;

function notFound(): never {
  throw new Response("Страница не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: NOINDEX_HEADERS,
  });
}

function tooManyRequests(retryAfterSeconds: number): never {
  throw new Response(
    rateLimitMessage({ allowed: false, remaining: 0, retryAfterSeconds }),
    {
      status: 429,
      headers: {
        ...NOINDEX_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
        "Retry-After": String(Math.max(1, retryAfterSeconds)),
      },
    },
  );
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) {
    return [
      { title: "Страница бригады – Смета" },
      { name: "robots", content: "noindex, nofollow" },
    ];
  }

  const view = loaderData.view;
  const url = loaderData.canonicalUrl;
  const title = view.name + " — бригада";
  const description =
    view.description ||
    "Прайс, выполненные объекты, отзывы и контакты бригады " + view.name + ".";
  const image = new URL("/icons/icon-512.png", url).toString();
  const contacts = view.contacts;
  const hasContacts =
    view.show.contacts &&
    (contacts.phone !== null ||
      contacts.email !== null ||
      contacts.address !== null);

  const business =
    loaderData.indexable && hasContacts
      ? {
          "@context": "https://schema.org",
          "@type": "GeneralContractor",
          "@id": url + "#business",
          name: view.name,
          url,
          ...(view.description ? { description: view.description } : {}),
          ...(contacts.phone ? { telephone: contacts.phone } : {}),
          ...(contacts.email ? { email: contacts.email } : {}),
          ...(contacts.address
            ? {
                address: {
                  "@type": "PostalAddress",
                  streetAddress: contacts.address,
                  addressCountry: "RU",
                },
              }
            : {}),
        }
      : null;

  return [
    { title },
    { name: "description", content: description },
    {
      name: "robots",
      content: loaderData.indexable ? "index, follow" : "noindex, nofollow",
    },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Смета" },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:url", content: url },
    { property: "og:image", content: image },
    { property: "og:image:alt", content: view.name },
    { property: "og:image:width", content: "512" },
    { property: "og:image:height", content: "512" },
    { name: "twitter:card", content: "summary" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: image },
    ...(business ? [{ "script:ld+json": business }] : []),
  ];
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const limit = consumeBrigadeRateLimit("page", request, params.slug);

  if (!limit.allowed) tooManyRequests(limit.retryAfterSeconds);

  const resolved = await resolveBrigadeBySlug(params.slug);

  if (!resolved || !resolved.entitled) notFound();

  const wantsPreview = new URL(request.url).searchParams.get("preview") === "1";
  let ownerPreview = false;

  if (!resolved.page.enabled || wantsPreview) {
    const session = await optionalSession(request);

    ownerPreview = session?.user.id === resolved.page.userId;
  }

  if (!resolved.page.enabled && !(wantsPreview && ownerPreview)) notFound();

  const preview = wantsPreview && ownerPreview;
  const view = await buildPublicBrigadeView(resolved);
  const customDomain =
    resolved.brand.active &&
    resolved.brand.domainPhase === "verified" &&
    resolved.brand.customDomain
      ? "https://" + resolved.brand.customDomain
      : null;
  const canonicalBase = customDomain ?? publicOrigin(request);

  return {
    view,
    preview,
    indexable: resolved.page.enabled && !preview,
    canonicalUrl:
      canonicalBase + "/b/" + encodeURIComponent(resolved.page.slug),
  } satisfies LoaderData;
}

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method.toUpperCase() !== "POST") {
    return new Response("Метод не поддерживается.", {
      status: 405,
      headers: { ...NOINDEX_HEADERS, Allow: "POST" },
    });
  }

  if (!isSameOriginRequest(request)) {
    return new Response("Запрос с другого сайта отклонён.", {
      status: 403,
      headers: NOINDEX_HEADERS,
    });
  }

  const limit = consumeBrigadeRateLimit("lead", request, params.slug);

  if (!limit.allowed) tooManyRequests(limit.retryAfterSeconds);

  const resolved = await resolveBrigadeBySlug(params.slug);

  if (!resolved || !resolved.entitled) notFound();
  if (!resolved.page.enabled) notFound();

  if (!resolved.page.showLeadForm) {
    return data(
      { error: "Форма заявки на этой странице отключена." },
      { status: 409 },
    );
  }

  const formData = await request.formData();

  // A filled trap is answered exactly like a real submission, so a bot learns
  // nothing and no row is written.
  if (isSpamTrapFilled(formData)) {
    return data({ ok: "Заявка отправлена. Бригада свяжется с вами." });
  }

  const parsed = parseLeadInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  await createBrigadeLead(resolved.page, parsed.value);

  return data({ ok: "Заявка отправлена. Бригада свяжется с вами." });
}

function telHref(phone: string): string | null {
  const dialable = phone.replace(/[^\d+]/gu, "");

  return /\d/u.test(dialable) ? "tel:" + dialable : null;
}

function Contact({
  label,
  value,
  href,
}: {
  label: string;
  value: string;
  href?: string | null;
}) {
  return (
    <Group gap="xs" align="flex-start" wrap="wrap">
      <Text size="sm" c="dimmed" w={{ base: 88, sm: 110 }}>
        {label}
      </Text>
      {href ? (
        <Anchor
          href={href}
          size="sm"
          style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
        >
          {value}
        </Anchor>
      ) : (
        <Text
          size="sm"
          style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
        >
          {value}
        </Text>
      )}
    </Group>
  );
}

export default function PublicBrigade({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { view, preview } = loaderData;
  const contacts = view.contacts;
  const hasContacts =
    view.show.contacts &&
    (contacts.phone !== null ||
      contacts.email !== null ||
      contacts.address !== null);

  return (
    <Container size="md" py={{ base: "lg", sm: 48 }}>
      <Stack gap="lg">
        {preview ? (
          <Alert
            color="yellow"
            title="Предпросмотр"
            data-testid="brigade-preview"
          >
            Так страницу увидите вы. Посетителям она отвечает 404, пока
            переключатель «Страница включена» не сохранён.
          </Alert>
        ) : null}

        <Paper
          withBorder
          p="md"
          radius="md"
          style={
            view.accentColor
              ? { borderTop: "3px solid " + view.accentColor }
              : undefined
          }
        >
          <Stack gap="sm">
            {view.logo ? (
              <Image
                src={view.logo}
                alt={"Логотип " + view.name}
                h={56}
                w="auto"
                fit="contain"
                style={{ alignSelf: "flex-start" }}
              />
            ) : null}
            <Title
              order={1}
              size="h3"
              style={{
                overflowWrap: "anywhere",
                color: view.accentColor ?? undefined,
              }}
            >
              {view.name}
            </Title>
            {view.description ? (
              <Text
                size="sm"
                style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
              >
                {view.description}
              </Text>
            ) : null}
            {hasContacts ? (
              <Stack gap={6} mt={4}>
                {contacts.phone ? (
                  <Contact
                    label="Телефон"
                    value={contacts.phone}
                    href={telHref(contacts.phone)}
                  />
                ) : null}
                {contacts.email ? (
                  <Contact
                    label="Почта"
                    value={contacts.email}
                    href={"mailto:" + contacts.email}
                  />
                ) : null}
                {contacts.address ? (
                  <Contact label="Адрес" value={contacts.address} />
                ) : null}
              </Stack>
            ) : null}
          </Stack>
        </Paper>

        {view.show.prices && view.prices.length > 0 ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                Прайс-лист
              </Title>
              <Stack gap={0}>
                {view.prices.map((price, index) => (
                  <Group
                    key={price.id}
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="xs"
                    py="xs"
                    style={{
                      borderTop:
                        index === 0
                          ? undefined
                          : "1px solid var(--mantine-color-default-border)",
                    }}
                    data-testid="brigade-price"
                  >
                    <Text
                      size="sm"
                      style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
                    >
                      {price.name}
                      <Text span size="xs" c="dimmed">
                        {" · " + price.unit}
                      </Text>
                    </Text>
                    <Text size="sm" fw={600} style={{ whiteSpace: "nowrap" }}>
                      {price.priceLabel}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Stack>
          </Paper>
        ) : null}

        {view.show.portfolio && view.portfolio.length > 0 ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="md">
              <Title order={2} size="h5">
                Выполненные объекты
              </Title>
              {view.portfolio.map((object) => (
                <Stack key={object.id} gap="xs">
                  <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                    {object.name}
                  </Text>
                  <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
                    {object.photos.map((photo) => (
                      <Image
                        key={photo.id}
                        src={photo.url}
                        alt={"Фото объекта " + object.name}
                        radius="sm"
                        h={140}
                        w="100%"
                        fit="cover"
                        data-testid="brigade-photo"
                      />
                    ))}
                  </SimpleGrid>
                </Stack>
              ))}
            </Stack>
          </Paper>
        ) : null}

        {view.show.reviews && view.reviews.length > 0 ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="md">
              <Title order={2} size="h5">
                Отзывы
              </Title>
              {view.reviews.map((review, index) => (
                <Stack
                  key={review.id}
                  gap={4}
                  pt={index === 0 ? 0 : "sm"}
                  style={{
                    borderTop:
                      index === 0
                        ? undefined
                        : "1px solid var(--mantine-color-default-border)",
                  }}
                  data-testid="brigade-public-review"
                >
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                      {review.authorName}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {review.createdAtLabel}
                    </Text>
                  </Group>
                  <Text
                    size="sm"
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    {review.text}
                  </Text>
                </Stack>
              ))}
            </Stack>
          </Paper>
        ) : null}

        {view.show.leadForm ? (
          <Paper withBorder p="md" radius="md" data-testid="brigade-lead-form">
            <Form method="post">
              <Stack gap="md">
                <Stack gap={2}>
                  <Title order={2} size="h5">
                    Оставить заявку
                  </Title>
                  <Text size="sm" c="dimmed">
                    Оставьте имя и телефон — бригада свяжется с вами.
                  </Text>
                </Stack>

                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  <TextInput
                    label="Имя"
                    name="name"
                    required
                    styles={{ input: { minHeight: 44 } }}
                  />
                  <TextInput
                    label="Телефон"
                    name="phone"
                    required
                    inputMode="tel"
                    styles={{ input: { minHeight: 44 } }}
                  />
                </SimpleGrid>

                <Textarea
                  label="Сообщение"
                  name="message"
                  minRows={3}
                  autosize
                  placeholder="Что нужно сделать и когда"
                />

                <div
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: "-10000px",
                    width: 1,
                    height: 1,
                    overflow: "hidden",
                  }}
                >
                  <label htmlFor="brigade-website">Сайт</label>
                  <input
                    id="brigade-website"
                    name={SPAM_TRAP_FIELD}
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                  />
                </div>

                <Button
                  type="submit"
                  style={{ minHeight: 44, alignSelf: "flex-start" }}
                >
                  Отправить заявку
                </Button>

                {actionData && "ok" in actionData ? (
                  <Alert color="green" data-testid="brigade-lead-success">
                    {actionData.ok}
                  </Alert>
                ) : null}
                {actionData && "error" in actionData ? (
                  <Alert color="red" data-testid="brigade-lead-error">
                    {actionData.error}
                  </Alert>
                ) : null}
              </Stack>
            </Form>
          </Paper>
        ) : null}

        {!view.show.leadForm && !hasContacts ? null : <Divider my={0} />}

        {view.showServiceBrand ? (
          <Text size="xs" c="dimmed" ta="center">
            {SERVICE_ATTRIBUTION}
          </Text>
        ) : null}
      </Stack>
    </Container>
  );
}
