import {
  Anchor,
  Button,
  Checkbox,
  Container,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.brigade";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import {
  countBrigadeLeads,
  createReview,
  deleteReview,
  getPageForUser,
  listBrigadeLeads,
  listPortfolioCandidates,
  listReviews,
  listSelectedObjectIds,
  savePageSettings,
  setPortfolioObjects,
  updateReview,
  type BrigadePageRow,
  type PortfolioCandidate,
} from "../lib/brigade/brigade.server";
import {
  parsePageSettings,
  parseReviewInput,
  PAGE_DESCRIPTION_MAX,
} from "../lib/brigade/inputs";
import { slugifyName } from "../lib/brigade/slug";
import { getProfileForUser } from "../lib/profile/profile.server";
import { formatRuDate } from "../lib/utils/dates";

export function meta() {
  return [
    { title: "Страница бригады – Смета" },
    {
      name: "description",
      content: "Публичная страница бригады, портфолио и заявки",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const intentSchema = z.enum([
  "save-settings",
  "create-review",
  "update-review",
  "delete-review",
  "save-portfolio",
]);

function leadSourceLabel(source: string): string {
  return source === "brigade-page" ? "Страница бригады" : source;
}

type BrigadeLoaderData = {
  allowed: boolean;
  page: BrigadePageRow | null;
  reviews: {
    id: string;
    authorName: string;
    text: string;
    createdAtLabel: string;
  }[];
  candidates: PortfolioCandidate[];
  selected: string[];
  leads: {
    id: string;
    name: string;
    phone: string;
    message: string;
    sourceLabel: string;
    createdAtLabel: string;
  }[];
  leadCount: number;
  suggestedSlug: string;
};

/** The settings screen and the lead inbox are owner-only and plan-gated. */
export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const entitlements = await getEntitlements(user.id);
  const allowed = entitlements.features.publicPage;
  const profile = await getProfileForUser(user.id);

  if (!allowed) {
    return data(
      {
        allowed: false,
        page: null,
        reviews: [],
        candidates: [],
        selected: [],
        leads: [],
        leadCount: 0,
        suggestedSlug: slugifyName(profile?.displayName ?? ""),
      } satisfies BrigadeLoaderData,
      { status: 403 },
    );
  }

  const [page, reviews, candidates, selected, leads, leadCount] =
    await Promise.all([
      getPageForUser(user.id),
      listReviews(user.id),
      listPortfolioCandidates(user.id),
      listSelectedObjectIds(user.id),
      listBrigadeLeads(user.id),
      countBrigadeLeads(user.id),
    ]);

  return {
    allowed: true,
    page,
    reviews: reviews.map((review) => ({
      id: review.id,
      authorName: review.authorName,
      text: review.text,
      createdAtLabel: formatRuDate(review.createdAt),
    })),
    candidates,
    selected,
    leads: leads.map((lead) => ({
      id: lead.id,
      name: lead.name,
      phone: lead.phone,
      message: lead.message,
      sourceLabel: leadSourceLabel(lead.source),
      createdAtLabel: formatRuDate(lead.createdAt),
    })),
    leadCount,
    suggestedSlug: slugifyName(
      profile?.displayName?.trim() || user.name || "Бригада",
    ),
  } satisfies BrigadeLoaderData;
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const entitlements = await getEntitlements(user.id);

  if (!entitlements.features.publicPage) {
    return data(
      {
        error:
          "Публичная страница входит в тариф «Бригада». Оформите его, чтобы включить страницу.",
      },
      { status: 403 },
    );
  }

  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "save-settings") {
    const parsed = parsePageSettings(formData);

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    const saved = await savePageSettings(user.id, parsed.value);

    if (!saved.ok) return data({ error: saved.error }, { status: 400 });

    return data({
      ok: saved.page.enabled
        ? "Страница включена."
        : "Настройки сохранены. Страница выключена.",
    });
  }

  if (intent.data === "save-portfolio") {
    const objectIds = formData
      .getAll("objectIds")
      .filter((value): value is string => typeof value === "string");
    const saved = await setPortfolioObjects(user.id, objectIds);

    if (!saved.ok) return data({ error: saved.error }, { status: 400 });

    return data({ ok: "Портфолио сохранено." });
  }

  if (intent.data === "delete-review") {
    const reviewId = String(formData.get("reviewId") ?? "");
    const deleted = await deleteReview(user.id, reviewId);

    if (!deleted) {
      throw new Response("Отзыв не найден", {
        status: 404,
        statusText: "Not Found",
      });
    }

    return data({ ok: "Отзыв удалён." });
  }

  const parsedReview = parseReviewInput(formData);

  if (!parsedReview.ok) {
    return data({ error: parsedReview.error }, { status: 400 });
  }

  if (intent.data === "create-review") {
    await createReview(user.id, parsedReview.value);

    return data({ ok: "Отзыв добавлен." });
  }

  const reviewId = String(formData.get("reviewId") ?? "");
  const updated = await updateReview(user.id, reviewId, parsedReview.value);

  if (!updated) {
    throw new Response("Отзыв не найден", {
      status: 404,
      statusText: "Not Found",
    });
  }

  return data({ ok: "Отзыв сохранён." });
}

type ActionData = { ok?: string; error?: string };

type SectionDefaults = {
  showPrices: boolean;
  showPortfolio: boolean;
  showReviews: boolean;
  showContacts: boolean;
  showLeadForm: boolean;
};

function Switches({ defaults }: { defaults: SectionDefaults }) {
  return (
    <Stack gap="xs">
      <Text fw={600} size="sm">
        Что показывать
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
        <Checkbox
          name="showPrices"
          value="1"
          label="Прайс-лист"
          defaultChecked={defaults.showPrices}
        />
        <Checkbox
          name="showPortfolio"
          value="1"
          label="Портфолио объектов"
          defaultChecked={defaults.showPortfolio}
        />
        <Checkbox
          name="showReviews"
          value="1"
          label="Отзывы"
          defaultChecked={defaults.showReviews}
        />
        <Checkbox
          name="showContacts"
          value="1"
          label="Контакты"
          defaultChecked={defaults.showContacts}
        />
        <Checkbox
          name="showLeadForm"
          value="1"
          label="Форма заявки"
          defaultChecked={defaults.showLeadForm}
        />
      </SimpleGrid>
    </Stack>
  );
}

export default function BrigadeSettings({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const {
    allowed,
    page,
    reviews,
    candidates,
    selected,
    leads,
    leadCount,
    suggestedSlug,
  } = loaderData;
  const result = actionData as ActionData | undefined;

  if (!allowed) {
    return (
      <Container size="sm" py={{ base: "xl", sm: 80 }}>
        <Paper withBorder p="xl" radius="md">
          <Stack gap="md">
            <Title order={1} size="h3">
              Публичная страница входит в «Бригаду»
            </Title>
            <Text>
              Своя страница с прайсом, портфолио, отзывами и формой заявки
              доступна на тарифе «Бригада» и выше. Сметы, клиенты и объекты
              продолжают работать на текущем тарифе.
            </Text>
            <Button component={Link} to="/billing" w="fit-content">
              Посмотреть тарифы
            </Button>
          </Stack>
        </Paper>
      </Container>
    );
  }

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Страница бригады
            </Title>
            <Text c="dimmed" size="sm">
              Прайс, завершённые объекты, отзывы и заявки на одной публичной
              странице.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            {page ? (
              <Button
                component={Link}
                to={"/b/" + page.slug + "?preview=1"}
                variant="default"
                style={{ minHeight: 44 }}
              >
                Предпросмотр
              </Button>
            ) : null}
            {page?.enabled ? (
              <Button
                component="a"
                href={"/b/" + page.slug}
                target="_blank"
                rel="noreferrer"
                style={{ minHeight: 44 }}
              >
                Открыть страницу
              </Button>
            ) : null}
          </Group>
        </Group>

        {result?.ok ? (
          <Notification type="success" message={result.ok} resetKey={result} />
        ) : null}
        {result?.error ? (
          <Notification type="error" message={result.error} resetKey={result} />
        ) : null}

        <Paper withBorder p="md" radius="md" data-testid="brigade-settings">
          <Form method="post">
            <Stack gap="md">
              <input type="hidden" name="intent" value="save-settings" />
              <Group
                justify="space-between"
                align="center"
                wrap="wrap"
                gap="md"
              >
                <Stack gap={2}>
                  <Title order={2} size="h5">
                    Настройки страницы
                  </Title>
                  <Text size="sm" c="dimmed">
                    Адрес страницы постоянный: после смены старую ссылку нужно
                    отправить заново.
                  </Text>
                </Stack>
                <Switch
                  name="enabled"
                  value="1"
                  label="Страница включена"
                  defaultChecked={page?.enabled ?? false}
                  data-testid="brigade-enabled"
                />
              </Group>

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <TextInput
                  label="Адрес страницы"
                  name="slug"
                  required
                  defaultValue={page?.slug ?? suggestedSlug}
                  placeholder="remont-kuhni"
                  description="Латинские буквы, цифры и дефис"
                  styles={{ input: { minHeight: 44 } }}
                  data-testid="brigade-slug"
                />
                <TextInput
                  label="Название"
                  value="Берётся из профиля исполнителя"
                  readOnly
                  styles={{ input: { minHeight: 44 } }}
                />
              </SimpleGrid>

              <Textarea
                label="Описание"
                name="description"
                defaultValue={page?.description ?? ""}
                maxLength={PAGE_DESCRIPTION_MAX}
                minRows={3}
                autosize
                placeholder="Чем занимается бригада, какой у неё опыт и подход"
              />

              <Switches
                defaults={{
                  showPrices: page?.showPrices ?? true,
                  showPortfolio: page?.showPortfolio ?? true,
                  showReviews: page?.showReviews ?? true,
                  showContacts: page?.showContacts ?? true,
                  showLeadForm: page?.showLeadForm ?? true,
                }}
              />

              <Stack gap="xs">
                <Text fw={600} size="sm">
                  Контакты на странице
                </Text>
                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                  <Checkbox
                    name="showPhone"
                    value="1"
                    label="Телефон"
                    defaultChecked={page?.showPhone ?? true}
                  />
                  <Checkbox
                    name="showEmail"
                    value="1"
                    label="Почта"
                    defaultChecked={page?.showEmail ?? false}
                  />
                  <Checkbox
                    name="showAddress"
                    value="1"
                    label="Адрес"
                    defaultChecked={page?.showAddress ?? false}
                  />
                </SimpleGrid>
                <Text size="xs" c="dimmed">
                  На страницу попадут только отмеченные контакты из профиля.
                </Text>
              </Stack>

              <Button
                type="submit"
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Сохранить настройки
              </Button>
            </Stack>
          </Form>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Form method="post">
            <Stack gap="md">
              <input type="hidden" name="intent" value="save-portfolio" />
              <Stack gap={2}>
                <Title order={2} size="h5">
                  Портфолио
                </Title>
                <Text size="sm" c="dimmed">
                  Выберите завершённые объекты. На странице появятся только
                  фотографии, отмеченные «видно клиенту».
                </Text>
              </Stack>

              {candidates.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Пока нет объектов с завершённой сметой. Завершите смету на
                  объекте и загрузите фото.
                </Text>
              ) : (
                <Stack gap="xs">
                  {candidates.map((candidate) => (
                    <Checkbox
                      key={candidate.id}
                      name="objectIds"
                      value={candidate.id}
                      label={
                        candidate.name +
                        " · фото: " +
                        candidate.photoCount +
                        (candidate.address ? " · " + candidate.address : "")
                      }
                      defaultChecked={selected.includes(candidate.id)}
                      disabled={candidate.photoCount === 0}
                      description={
                        candidate.photoCount === 0
                          ? "Добавьте видимое клиенту фото в смету"
                          : undefined
                      }
                    />
                  ))}
                </Stack>
              )}

              <Button
                type="submit"
                variant="default"
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Сохранить портфолио
              </Button>
            </Stack>
          </Form>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Title order={2} size="h5">
              Отзывы
            </Title>

            <Form method="post">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="create-review" />
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  <TextInput
                    label="Автор"
                    name="authorName"
                    required
                    styles={{ input: { minHeight: 44 } }}
                  />
                  <TextInput
                    label="Текст отзыва"
                    name="text"
                    required
                    styles={{ input: { minHeight: 44 } }}
                  />
                </SimpleGrid>
                <Button
                  type="submit"
                  variant="default"
                  style={{ minHeight: 44, alignSelf: "flex-start" }}
                >
                  Добавить отзыв
                </Button>
              </Stack>
            </Form>

            {reviews.length === 0 ? (
              <Text size="sm" c="dimmed">
                Отзывов пока нет.
              </Text>
            ) : (
              <Stack gap="md">
                {reviews.map((review) => (
                  <Paper
                    key={review.id}
                    withBorder
                    p="sm"
                    radius="sm"
                    data-testid="brigade-review"
                  >
                    <Stack gap="sm">
                      <Text size="xs" c="dimmed">
                        {review.createdAtLabel}
                      </Text>
                      <Form method="post">
                        <Stack gap="sm">
                          <input
                            type="hidden"
                            name="intent"
                            value="update-review"
                          />
                          <input
                            type="hidden"
                            name="reviewId"
                            value={review.id}
                          />
                          <TextInput
                            label="Автор"
                            name="authorName"
                            defaultValue={review.authorName}
                            required
                            styles={{ input: { minHeight: 44 } }}
                          />
                          <Textarea
                            label="Текст отзыва"
                            name="text"
                            defaultValue={review.text}
                            required
                            minRows={2}
                            autosize
                          />
                          <Group gap="sm" wrap="wrap">
                            <Button
                              type="submit"
                              variant="default"
                              style={{ minHeight: 44 }}
                            >
                              Сохранить отзыв
                            </Button>
                          </Group>
                        </Stack>
                      </Form>
                      <Form method="post">
                        <input
                          type="hidden"
                          name="intent"
                          value="delete-review"
                        />
                        <input
                          type="hidden"
                          name="reviewId"
                          value={review.id}
                        />
                        <Button
                          type="submit"
                          color="red"
                          variant="subtle"
                          style={{ minHeight: 44 }}
                        >
                          Удалить отзыв
                        </Button>
                      </Form>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md" data-testid="brigade-inbox">
          <Stack gap="md">
            <Group justify="space-between" align="baseline" wrap="wrap">
              <Title order={2} size="h5">
                Заявки
              </Title>
              <Text size="sm" c="dimmed">
                Всего: {leadCount}
              </Text>
            </Group>

            {leads.length === 0 ? (
              <Text size="sm" c="dimmed">
                Заявок пока нет. Они появятся здесь после отправки формы на
                странице.
              </Text>
            ) : (
              <Stack gap="sm">
                {leads.map((lead) => (
                  <Paper
                    key={lead.id}
                    withBorder
                    p="sm"
                    radius="sm"
                    data-testid="brigade-lead"
                  >
                    <Stack gap={4}>
                      <Group justify="space-between" wrap="wrap" gap="xs">
                        <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                          {lead.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {lead.createdAtLabel} · {lead.sourceLabel}
                        </Text>
                      </Group>
                      <Anchor
                        href={"tel:" + lead.phone.replace(/[^\d+]/gu, "")}
                        size="sm"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {lead.phone}
                      </Anchor>
                      {lead.message ? (
                        <Text
                          size="sm"
                          style={{
                            whiteSpace: "pre-wrap",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {lead.message}
                        </Text>
                      ) : null}
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
          </Stack>
        </Paper>
      </Stack>
    </Container>
  );
}
