import {
  Anchor,
  Box,
  Button,
  Container,
  Divider,
  Group,
  Image,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconPhone from "@tabler/icons-react/icons/IconPhone";

import type { Route } from "./+types/s.$token";
import { consumeShareRateLimit } from "../lib/auth/rate-limit.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { getEstimateForUser } from "../lib/estimates/estimates.server";
import { getEstimateRevisionForUser } from "../lib/estimates/revisions.server";
import { revisionSnapshotToPdfSource } from "../lib/estimates/revisions";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import {
  buildEstimatePdfView,
  SERVICE_ATTRIBUTION,
  type EstimatePdfView,
  type PdfEstimateSource,
} from "../lib/estimates/pdf-view";
import { resolveShareLink } from "../lib/estimates/share-token.server";
import {
  PHOTO_KIND_ORDER,
  normalizePhotoKind,
  type PhotoKind,
  photoKindLabel,
} from "../lib/photos/photo-kind";
import { listClientVisiblePhotos } from "../lib/photos/photos.server";
import { getProfileForUser } from "../lib/profile/profile.server";

/**
 * The customer's read-only page behind a share link. It never reads a session:
 * the token is the only credential, and an unknown or revoked one is the same
 * 404. The page reuses the PDF view model, so the customer and the file cannot
 * disagree about a total or a line.
 *
 * Nothing here is cacheable: revocation must take effect on the next request,
 * and the URL must not be indexed or previewed by search engines.
 */

const SHARE_PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData.estimate.title + " – Смета" },
    {
      name: "description",
      content: "Смета для заказчика: работы, материалы и итог",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export function headers({ errorHeaders }: Route.HeadersArgs): Headers {
  const merged = new Headers(SHARE_PAGE_HEADERS);
  const retryAfter = errorHeaders?.get("Retry-After");

  // A thrown 429 carries the wait time; the headers export is the only place
  // document headers are read, so it has to be copied through explicitly.
  if (retryAfter) merged.set("Retry-After", retryAfter);

  return merged;
}

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: SHARE_PAGE_HEADERS,
  });
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return new Response("Слишком много запросов. Попробуйте позже.", {
    status: 429,
    headers: {
      ...SHARE_PAGE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Retry-After": String(Math.max(1, retryAfterSeconds)),
    },
  });
}

/**
 * A dialable form of the contractor's phone: keep the leading + and digits.
 * A phone with no digits has no useful link, so it yields null.
 */
function telHref(phone: string): string | null {
  const dialable = phone.replace(/[^\d+]/g, "");

  return /\d/.test(dialable) ? "tel:" + dialable : null;
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const limit = consumeShareRateLimit("page", request, params.token);

  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);

  const share = await resolveShareLink(params.token);

  if (!share) notFound();

  const estimate = await getEstimateForUser(share.userId, share.estimateId);

  // The link cascades away with its estimate; a stray row is still a 404.
  if (!estimate) notFound();

  // A share link can point at one version (?revision=<id>); approval will use
  // the same lookup. Only versions of this shared estimate resolve.
  const revisionId = new URL(request.url).searchParams.get("revision");
  let document: PdfEstimateSource = estimate;

  if (revisionId) {
    const revision = await getEstimateRevisionForUser(
      share.userId,
      share.estimateId,
      revisionId,
    );

    if (!revision) notFound();

    document = revisionSnapshotToPdfSource(revision.snapshot);
  }

  const [profile, entitlements, photoRows] = await Promise.all([
    getProfileForUser(share.userId),
    getEntitlements(share.userId),
    listClientVisiblePhotos(share.estimateId),
  ]);

  const photos = photoRows.map((photo) => {
    const kind = normalizePhotoKind(photo.kind);

    return {
      id: photo.id,
      kind,
      label: photoKindLabel(kind),
      url: "/s/" + params.token + "/photos/" + photo.id,
    };
  });
  const photoGroups = PHOTO_KIND_ORDER.map((kind: PhotoKind) => ({
    kind,
    label: photoKindLabel(kind),
    photos: photos.filter((photo) => photo.kind === kind),
  })).filter((group) => group.photos.length > 0);

  return {
    token: params.token,
    estimate: buildEstimatePdfView(
      document,
      profile,
      pdfAccessFromEntitlements(entitlements),
    ),
    photoGroups,
  };
}

type NumberedItem = EstimatePdfView["sections"][number]["items"][number];

function ItemRow({ item }: { item: NumberedItem }) {
  return (
    <Box
      py="xs"
      style={{
        borderTop: "1px solid var(--mantine-color-default-border)",
        minWidth: 0,
      }}
    >
      <Stack gap={4}>
        <Group justify="space-between" align="flex-start" wrap="wrap" gap={4}>
          <Text size="sm" fw={500} style={{ overflowWrap: "anywhere" }}>
            {item.number}. {item.name}
          </Text>
          <Text size="sm" fw={600} style={{ whiteSpace: "nowrap" }}>
            {item.totalLabel}
          </Text>
        </Group>
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {item.quantityLabel} {item.unit} × {item.unitPriceLabel}
        </Text>
      </Stack>
    </Box>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <Group gap="xs" align="flex-start" wrap="wrap">
      <Text size="sm" c="dimmed" w={{ base: 120, sm: 140 }}>
        {label}
      </Text>
      <Text
        size="sm"
        style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
      >
        {value}
      </Text>
    </Group>
  );
}

export default function PublicEstimate({ loaderData }: Route.ComponentProps) {
  const { token, estimate, photoGroups } = loaderData;
  const { contractor } = estimate;
  const callHref = contractor.phone ? telHref(contractor.phone) : null;
  const subtitle = [
    estimate.number ? "№ " + estimate.number : null,
    estimate.documentDateLabel ? "от " + estimate.documentDateLabel : null,
    estimate.validUntilLabel
      ? "действует до " + estimate.validUntilLabel
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <Container size="sm" py={{ base: "lg", sm: 48 }}>
      <Stack gap="lg">
        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            {contractor.logo ? (
              <Image
                src={contractor.logo}
                alt="Логотип исполнителя"
                h={56}
                w="auto"
                fit="contain"
                style={{ alignSelf: "flex-start" }}
              />
            ) : null}

            <Stack gap={4}>
              <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
                {estimate.title}
              </Title>
              {subtitle ? (
                <Text size="sm" c="dimmed">
                  {subtitle}
                </Text>
              ) : null}
              {contractor.name ? (
                <Text size="sm" fw={500}>
                  {contractor.name}
                </Text>
              ) : null}
            </Stack>

            <Group gap="sm" wrap="wrap">
              <Button
                component="a"
                href={"/s/" + token + "/pdf"}
                leftSection={<IconDownload size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                Скачать PDF
              </Button>
              {callHref ? (
                <Button
                  component="a"
                  href={callHref}
                  variant="default"
                  leftSection={<IconPhone size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                >
                  Позвонить
                </Button>
              ) : null}
            </Group>
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            <Title order={2} size="h5">
              Документ
            </Title>
            {estimate.number ? (
              <Field label="Номер" value={estimate.number} />
            ) : null}
            {estimate.documentDateLabel ? (
              <Field label="Дата" value={estimate.documentDateLabel} />
            ) : null}
            {estimate.validUntilLabel ? (
              <Field label="Действует до" value={estimate.validUntilLabel} />
            ) : null}
            {estimate.clientName ? (
              <Field label="Заказчик" value={estimate.clientName} />
            ) : null}
            {estimate.clientPhone ? (
              <Field label="Телефон заказчика" value={estimate.clientPhone} />
            ) : null}
            {estimate.objectName ? (
              <Field label="Объект" value={estimate.objectName} />
            ) : null}
            {estimate.address ? (
              <Field label="Адрес" value={estimate.address} />
            ) : null}
          </Stack>
        </Paper>

        {estimate.hasSections ? (
          <Stack gap="md">
            {estimate.sections.map((section) => (
              <Paper key={section.number} withBorder p="md" radius="md">
                <Stack gap="xs">
                  <Group
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap={4}
                  >
                    <Title
                      order={2}
                      size="h6"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {section.number}. {section.title}
                    </Title>
                    <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                      {section.totalLabel}
                    </Text>
                  </Group>
                  {section.items.length === 0 ? (
                    <Text size="sm" c="dimmed">
                      Позиции не добавлены.
                    </Text>
                  ) : (
                    section.items.map((item) => (
                      <ItemRow key={item.number} item={item} />
                    ))
                  )}
                </Stack>
              </Paper>
            ))}
          </Stack>
        ) : (
          <Paper withBorder p="xl" radius="md">
            <Stack gap="xs">
              <Title order={2} size="h5">
                Пока нет работ
              </Title>
              <Text size="sm" c="dimmed">
                Исполнитель ещё не добавил разделы и позиции. Обновите страницу
                позже или свяжитесь с ним по телефону ниже.
              </Text>
            </Stack>
          </Paper>
        )}

        {photoGroups.length > 0 ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="md">
              <Title order={2} size="h5">
                Фотографии
              </Title>
              {photoGroups.map((group) => (
                <Stack gap="xs" key={group.kind}>
                  <Text fw={600} size="sm">
                    {group.label}
                  </Text>
                  <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
                    {group.photos.map((photo) => (
                      <Image
                        key={photo.id}
                        src={photo.url}
                        alt={group.label}
                        data-testid="public-photo"
                        radius="sm"
                        h={140}
                        w="100%"
                        fit="cover"
                      />
                    ))}
                  </SimpleGrid>
                </Stack>
              ))}
            </Stack>
          </Paper>
        ) : null}
        <Paper withBorder p="md" radius="md">
          <Stack gap="xs">
            {estimate.adjustment ? (
              <>
                <Group justify="space-between" gap="md" wrap="wrap">
                  <Text c="dimmed">Подытог</Text>
                  <Text fw={600}>{estimate.subtotalLabel}</Text>
                </Group>
                <Group justify="space-between" gap="md" wrap="wrap">
                  <Text c="dimmed">{estimate.adjustment.label}</Text>
                  <Text fw={600}>{estimate.adjustment.amountLabel}</Text>
                </Group>
                <Divider />
              </>
            ) : null}
            <Group justify="space-between" gap="md" wrap="wrap">
              <Text fw={600}>Итого</Text>
              <Text fw={700} size="xl" style={{ overflowWrap: "anywhere" }}>
                {estimate.totalLabel}
              </Text>
            </Group>
          </Stack>
        </Paper>

        {estimate.note ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap={4}>
              <Title order={2} size="h6">
                Примечание
              </Title>
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {estimate.note}
              </Text>
            </Stack>
          </Paper>
        ) : null}

        {estimate.watermark ? (
          <Text size="xs" c="dimmed" ta="center">
            {SERVICE_ATTRIBUTION}
          </Text>
        ) : null}

        {estimate.hasContractor ? (
          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h6">
                Исполнитель
              </Title>
              {contractor.name ? (
                <Field label="Название" value={contractor.name} />
              ) : null}
              {contractor.phone && callHref ? (
                <Group gap="xs" align="flex-start" wrap="wrap">
                  <Text size="sm" c="dimmed" w={{ base: 120, sm: 140 }}>
                    Телефон
                  </Text>
                  <Anchor
                    href={callHref}
                    size="sm"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {contractor.phone}
                  </Anchor>
                </Group>
              ) : null}
              {contractor.email ? (
                <Group gap="xs" align="flex-start" wrap="wrap">
                  <Text size="sm" c="dimmed" w={{ base: 120, sm: 140 }}>
                    Почта
                  </Text>
                  <Anchor
                    href={"mailto:" + contractor.email}
                    size="sm"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {contractor.email}
                  </Anchor>
                </Group>
              ) : null}
              {contractor.address ? (
                <Field label="Адрес" value={contractor.address} />
              ) : null}
            </Stack>
          </Paper>
        ) : null}
      </Stack>
    </Container>
  );
}
