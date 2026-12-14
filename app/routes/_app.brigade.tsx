import {
  Anchor,
  Button,
  Checkbox,
  Divider,
  Group,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { Fragment } from "react";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.brigade";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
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
      <PageShell>
        <PageGrid>
          <EmptyState
            title="Публичная страница входит в «Бригаду»"
            description="Своя страница с прайсом, портфолио, отзывами и формой заявки доступна на тарифе «Бригада» и выше. Сметы, клиенты и объекты продолжают работать на текущем тарифе."
            actions={
              <Button component={Link} to="/billing">
                Посмотреть тарифы
              </Button>
            }
          />
        </PageGrid>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Страница бригады"
          description="Прайс, завершённые объекты, отзывы и заявки на одной публичной странице."
          actions={
            page ? (
              <>
                <Button
                  component={Link}
                  to={"/b/" + page.slug + "?preview=1"}
                  variant="default"
                >
                  Предпросмотр
                </Button>
                {page.enabled ? (
                  <Button
                    component="a"
                    href={"/b/" + page.slug}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Открыть страницу
                  </Button>
                ) : null}
              </>
            ) : undefined
          }
        />

        {result?.ok ? (
          <Notification type="success" message={result.ok} resetKey={result} />
        ) : null}
        {result?.error ? (
          <Notification type="error" message={result.error} resetKey={result} />
        ) : null}

        <DataPanel
          title="Настройки страницы"
          description="Адрес страницы постоянный: после смены старую ссылку нужно отправить заново."
          data-testid="brigade-settings"
        >
          <Form method="post">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="save-settings" />

              <Switch
                name="enabled"
                value="1"
                label="Страница включена"
                defaultChecked={page?.enabled ?? false}
                data-testid="brigade-enabled"
              />

              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Адрес страницы"
                  name="slug"
                  required
                  size="sm"
                  defaultValue={page?.slug ?? suggestedSlug}
                  placeholder="remont-kuhni"
                  description="Латинские буквы, цифры и дефис"
                  data-testid="brigade-slug"
                />
                <TextInput
                  label="Название"
                  value="Берётся из профиля исполнителя"
                  readOnly
                  size="sm"
                />
              </SimpleGrid>

              <Textarea
                label="Описание"
                name="description"
                size="sm"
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
                size="sm"
                style={{ alignSelf: "flex-start" }}
              >
                Сохранить настройки
              </Button>
            </Stack>
          </Form>
        </DataPanel>

        <DataPanel
          title="Портфолио"
          description="Выберите завершённые объекты. На странице появятся только фотографии, отмеченные «видно клиенту»."
        >
          <Form method="post">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="save-portfolio" />

              {candidates.length === 0 ? (
                <EmptyState
                  title="Пока нет объектов с завершённой сметой"
                  description="Завершите смету на объекте и загрузите фото."
                />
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
                size="sm"
                style={{ alignSelf: "flex-start" }}
              >
                Сохранить портфолио
              </Button>
            </Stack>
          </Form>
        </DataPanel>

        <DataPanel title="Отзывы">
          <Stack gap="md">
            <Form method="post">
              <Stack gap="sm">
                <input type="hidden" name="intent" value="create-review" />
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <TextInput
                    label="Автор"
                    name="authorName"
                    required
                    size="sm"
                  />
                  <TextInput
                    label="Текст отзыва"
                    name="text"
                    required
                    size="sm"
                  />
                </SimpleGrid>
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  style={{ alignSelf: "flex-start" }}
                >
                  Добавить отзыв
                </Button>
              </Stack>
            </Form>

            {reviews.length === 0 ? (
              <EmptyState title="Отзывов пока нет" />
            ) : (
              <Stack gap="md">
                {reviews.map((review, index) => (
                  <Fragment key={review.id}>
                    {index === 0 ? null : <Divider />}
                    <Stack gap="sm" data-testid="brigade-review">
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
                            size="sm"
                            defaultValue={review.authorName}
                            required
                          />
                          <Textarea
                            label="Текст отзыва"
                            name="text"
                            size="sm"
                            defaultValue={review.text}
                            required
                            minRows={2}
                            autosize
                          />
                          <Group gap="sm" wrap="wrap">
                            <Button type="submit" variant="default" size="sm">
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
                          size="sm"
                        >
                          Удалить отзыв
                        </Button>
                      </Form>
                    </Stack>
                  </Fragment>
                ))}
              </Stack>
            )}
          </Stack>
        </DataPanel>

        <DataPanel
          title="Заявки"
          data-testid="brigade-inbox"
          actions={
            <Text size="sm" c="dimmed">
              Всего: {leadCount}
            </Text>
          }
        >
          {leads.length === 0 ? (
            <EmptyState
              title="Заявок пока нет"
              description="Они появятся здесь после отправки формы на странице."
            />
          ) : (
            <Stack gap={0}>
              {leads.map((lead, index) => (
                <Fragment key={lead.id}>
                  {index === 0 ? null : <Divider />}
                  <Stack gap={4} py="sm" data-testid="brigade-lead">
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
                </Fragment>
              ))}
            </Stack>
          )}
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
