import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Container,
  Divider,
  Group,
  List,
  Paper,
  Radio,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useEffect } from "react";
import { data, Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/_app.billing._index";
import { CancellationPanel } from "../components/CancellationPanel";
import { SavedCard } from "../components/SavedCard";
import { SubscriptionControls } from "../components/SubscriptionControls";
import { requireSession } from "../lib/auth/session.server";
import {
  getBillingState,
  type BillingPageState,
} from "../lib/billing/subscription.server";
import {
  autopaymentConsentLabel,
  consentDocumentVersion,
  consentLabel,
} from "../lib/billing/consent.server";
import {
  billingView,
  cancellationNotice,
  type BillingCancellationNotice,
  type BillingView,
  type BillingViewActions,
} from "../lib/billing/billing-view.server";
import { runBillingAction } from "../lib/billing/checkout.server";
import { billingConfig } from "../lib/billing/config.server";
import { formatRuDate } from "../lib/utils/dates";
import {
  formatRub,
  planOffers,
  planTiers,
  type PlanOffer,
  type PlanTierOffer,
} from "../lib/billing/plans.server";
import { submissionPhase, type SubmissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Оплата – Смета" },
    {
      name: "description",
      content:
        "Тарифы Старт, Про, Бригада и Бизнес: что входит и сколько стоит",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const session = requireSession(context);
  const state = await getBillingState(session.user.id);

  // The annual plan is offered only while the separate switch allows it. The
  // page receives labels, never the catalogue or the config module itself.
  const config = billingConfig();
  const tiers = planTiers({
    annualEnabled: config.annualEnabled,
  });
  const offers = planOffers({
    annualEnabled: config.annualEnabled,
  });
  // One view for the whole page: the alerts, the details each phase owns and
  // every control come from the union, never from the flags behind it.
  const { view, actions } = billingView(state, {
    allowTestPayments: config.allowTestPayments,
  });
  // Every refund is shown, not only the ones a cancelled phase owns: a
  // replaced checkout can be refunded while the replacement is still pending.
  const ownedRefunds = state.refunds;
  // The cancellation notice is one derivation shared with the account page.
  const notice = cancellationNotice(view);

  return {
    state,
    view,
    actions,
    notice,
    tiers,
    offers,
    allowTestPayments: config.allowTestPayments,
    terms: consentLabel(),
    resumeTerms: autopaymentConsentLabel(),
    legalVersion: consentDocumentVersion(),
    history: state.payments.map((entry) => ({
      ...entry,
      amountLabel: formatRub(entry.amountMinor),
    })),
    refundHistory: ownedRefunds.map((entry) => ({
      ...entry,
      amountLabel: formatRub(entry.amountMinor),
    })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const session = requireSession(context);
  const outcome = await runBillingAction(
    request,
    await request.formData(),
    session,
  );

  if (outcome.type === "redirect") throw outcome.response;

  return data(outcome.data, { status: outcome.status });
}

/** The row's state in the page's words: money back is not the same as sent. */
function refundStatusLabel(status: string): string {
  if (status === "succeeded") return "возвращено";
  if (status === "pending") return "в ожидании";
  if (status === "failed") return "ошибка";

  return status;
}

/** Payment kinds and statuses are stored in English; the page is Russian. */
function paymentKindLabel(kind: string): string {
  if (kind === "initial") return "первый платёж";
  if (kind === "renewal") return "продление";

  return kind;
}

function paymentStatusLabel(status: string): string {
  if (status === "succeeded") return "успешно";
  if (status === "pending") return "в ожидании";
  if (status === "failed") return "ошибка";
  if (status === "canceled") return "отменён";

  return status;
}

/** Hydrated navigation only; the visible link below it works without JS. */
function ContinueToProvider({ url }: { url: string }) {
  useEffect(() => {
    window.location.assign(url);
  }, [url]);

  return null;
}

function FreeCard() {
  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={2} size="h5">
            Бесплатный
          </Title>
          <Badge variant="light">Текущий тариф</Badge>
        </Group>
        <Text fw={600}>0 ₽</Text>
        <Text size="sm" c="dimmed">
          До трёх смет. Редактор, PDF и публичная ссылка работают полностью, но
          документы несут подпись «Сделано в Смете», а логотип недоступен. Уже
          созданные сметы остаются доступными после отмены платного тарифа.
        </Text>
      </Stack>
    </Paper>
  );
}

/** The panel never renders the free view; the page shows the offer instead. */
type SubscriberView = Exclude<BillingView, { kind: "free" }>;

/** The one alert a subscriber's phase owns; only one case can match. */
function SubscriberAlerts({ view }: { view: SubscriberView }) {
  return (
    <>
      {view.kind === "past_due" ? (
        <Alert color="yellow" title="Платёж не прошёл">
          <Stack gap={4}>
            {view.failureMessage ? (
              <Text size="sm">{view.failureMessage}</Text>
            ) : null}
            <Text size="sm">
              Неудачная попытка {view.attemptCount} из {view.maxAttempts}.
            </Text>
            {view.nextRetryAt ? (
              <Text size="sm">
                Следующая попытка: {formatRuDate(view.nextRetryAt)}.
              </Text>
            ) : null}
            {view.accessEndsAt ? (
              <Text size="sm">
                Доступ действует до {formatRuDate(view.accessEndsAt)}.
              </Text>
            ) : null}
            <Anchor href="#start-subscription">
              Добавить новый способ оплаты
            </Anchor>
          </Stack>
        </Alert>
      ) : null}

      {view.kind === "rebind_required" ? (
        <Alert color="red" title="Добавьте новый способ оплаты">
          <Stack gap={4}>
            {view.failureMessage ? (
              <Text size="sm">{view.failureMessage}</Text>
            ) : null}
            <Text size="sm">
              Автоматические платежи остановлены. Добавьте новый способ оплаты и
              примите условия автоплатежа, чтобы возобновить подписку.
            </Text>
            <Anchor href="#start-subscription">
              Добавить новый способ оплаты
            </Anchor>
          </Stack>
        </Alert>
      ) : null}

      {view.kind === "suspended" ? (
        <Alert color="red" title="Подписка приостановлена">
          <Stack gap={4}>
            {view.failureMessage ? (
              <Text size="sm">{view.failureMessage}</Text>
            ) : null}
            <Text size="sm">
              Доступ закончился. Оформите новую подписку ниже, чтобы продолжить.
            </Text>
          </Stack>
        </Alert>
      ) : null}

      {view.kind === "test_only" ? (
        <Alert color="yellow" title="Тестовая подписка">
          Эта подписка создана тестовым платежом и не даёт настоящего доступа.
        </Alert>
      ) : null}
    </>
  );
}

function SubscriberPanel({
  view,
  actions,
  state,
  notice,
  offers,
  submission,
  resumeTerms,
}: {
  view: SubscriberView;
  actions: BillingViewActions;
  state: BillingPageState;
  notice: BillingCancellationNotice;
  offers: PlanOffer[];
  submission: (intent: string) => SubmissionPhase;
  resumeTerms: string;
}) {
  const planName = state.plan?.name ?? "Платный тариф";
  const price = state.plan?.priceLabel ?? null;
  const notActive = view.kind === "incomplete" || view.kind === "canceled";

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="md">
        <Group justify="space-between">
          <Title order={2} size="h5">
            Ваш тариф {planName}
          </Title>
          <Badge color={view.badge.color} variant="light">
            {view.badge.label}
          </Badge>
        </Group>

        {price ? (
          <Text size="sm">
            {price} / {state.plan?.intervalLabel ?? "период оплаты"}
          </Text>
        ) : null}

        <SubscriberAlerts view={view} />

        {view.kind === "active" && view.nextChargeAt ? (
          <Text size="sm">
            Следующее списание: {formatRuDate(view.nextChargeAt)}
          </Text>
        ) : null}

        <SavedCard card={view.card} />

        <CancellationPanel
          notice={notice}
          canResume={actions.canResume}
          resumeTerms={resumeTerms}
          submission={submission}
        />

        {notActive ? (
          <Text size="sm" c="dimmed">
            Эта подписка сейчас неактивна. Ниже можно оформить новую.
          </Text>
        ) : null}

        <SubscriptionControls actions={actions} submission={submission} />

        {view.kind === "active" ? (
          <PlanChangePanel
            pendingPlanId={state.pendingPlanId ?? null}
            offers={offers}
            submission={submission}
          />
        ) : null}
      </Stack>
    </Paper>
  );
}

/** "Про — 1 490 ₽ / 1 месяц": one radio's accessible label. */
function offerLabel(offer: PlanOffer): string {
  return offer.name + " — " + offer.priceLabel + " / " + offer.intervalLabel;
}

/**
 * One tier card with both periods. The card is the visual unit; the radios
 * inside it are the form value. Four tiers stay readable at 360 px, where a
 * radio per offer in a ten-column grid did not.
 */
function PlanCard({ tier }: { tier: PlanTierOffer }) {
  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="sm" h="100%">
        <Group justify="space-between" align="flex-start">
          <Title order={3} size="h5">
            {tier.name}
          </Title>
          {tier.tier === "pro" ? (
            <Badge color="blue" variant="light">
              Чаще всего
            </Badge>
          ) : null}
        </Group>
        <Text size="sm" c="dimmed">
          {tier.description}
        </Text>
        <Group gap={6} align="baseline">
          <Text fw={700} size="xl">
            {tier.monthly.priceLabel}
          </Text>
          <Text size="sm" c="dimmed">
            / {tier.monthly.intervalLabel}
          </Text>
        </Group>
        {tier.annual ? (
          <Group gap={6} align="baseline">
            <Text size="sm" c="dimmed">
              Или
            </Text>
            <Text size="sm" fw={600}>
              {tier.annual.priceLabel}
            </Text>
            <Text size="sm" c="dimmed">
              / {tier.annual.intervalLabel}
            </Text>
          </Group>
        ) : null}
        <List size="sm" spacing={4}>
          {tier.highlights.map((highlight) => (
            <List.Item key={highlight}>{highlight}</List.Item>
          ))}
        </List>
        <Stack gap="xs" mt="auto">
          <Radio value={tier.monthly.planId} label={offerLabel(tier.monthly)} />
          {tier.annual ? (
            <Radio value={tier.annual.planId} label={offerLabel(tier.annual)} />
          ) : null}
        </Stack>
      </Stack>
    </Paper>
  );
}

/**
 * One purchase form for every offered plan. The chosen plan identifier goes
 * to the server, which reads the price from its own catalogue; the consent box
 * starts unticked. The grid is grouped by tier, never one radio per offer in a
 * flat grid.
 */
function StartSubscription({
  tiers,
  terms,
  legalVersion,
  title,
  submission,
}: {
  tiers: PlanTierOffer[];
  terms: string;
  legalVersion: string;
  title: string;
  submission: (intent: string) => SubmissionPhase;
}) {
  // Pro is the default because it is the tier the copy and the landing lead
  // with; a missing Pro falls back to the first sellable tier.
  const defaultPlanId =
    tiers.find((tier) => tier.tier === "pro")?.monthly.planId ??
    tiers[0]?.monthly.planId;

  return (
    <Paper withBorder p="lg" radius="md" id="start-subscription">
      <Form method="post">
        <input type="hidden" name="intent" value="checkout" />
        <Stack gap="md">
          <Stack gap={4}>
            <Title order={2} size="h5">
              {title}
            </Title>
            <Text size="sm" c="dimmed">
              За первый период вы заплатите стоимость выбранного тарифа в
              ЮKassa, затем платежи будут проходить автоматически в начале
              каждого периода, пока вы не отмените подписку. Указанный там
              способ оплаты сохраняется, чтобы следующий период можно было
              списать.
            </Text>
          </Stack>

          <Divider />

          <Radio.Group
            name="planId"
            defaultValue={defaultPlanId}
            label="Тариф и период"
          >
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" mt="xs">
              {tiers.map((tier) => (
                <PlanCard key={tier.tier} tier={tier} />
              ))}
            </SimpleGrid>
          </Radio.Group>

          <Divider />

          <TextInput
            name="promoCode"
            label="Промокод"
            placeholder="Например, WINTER20"
            description="Скидка действует на первый оплаченный период. Со следующего периода списывается обычная цена выбранного тарифа."
            maxLength={40}
          />

          <Divider />

          <Checkbox
            name="consent"
            value="yes"
            label={
              <Stack gap={4}>
                <Text size="sm" component="span">
                  {terms}
                </Text>
                <Text size="xs" c="dimmed" component="span">
                  Подробнее:{" "}
                  <Anchor
                    component={Link}
                    to="/legal/offer"
                    onClick={(event) => event.stopPropagation()}
                  >
                    оферта
                  </Anchor>
                  ,{" "}
                  <Anchor
                    component={Link}
                    to="/legal/consents/personal-data"
                    onClick={(event) => event.stopPropagation()}
                  >
                    согласие на обработку данных
                  </Anchor>
                  ,{" "}
                  <Anchor
                    component={Link}
                    to="/legal/consents/autopayment"
                    onClick={(event) => event.stopPropagation()}
                  >
                    согласие на автоплатежи
                  </Anchor>
                  . Версия документов: {legalVersion}.
                </Text>
              </Stack>
            }
          />

          <Group>
            <Button
              type="submit"
              loading={submission("checkout").phase === "submitting"}
            >
              Перейти к оплате
            </Button>
            <Text size="xs" c="dimmed">
              Флажок согласия изначально не установлен; без него оплата
              невозможна.
            </Text>
          </Group>
        </Stack>
      </Form>
    </Paper>
  );
}

/**
 * A next-period change, never a mid-cycle charge. The panel writes one plan
 * identifier; the renewal tick charges its price only when the paid period is
 * over. The copy names the manual "switch now" path so nobody expects an
 * immediate upgrade to be free.
 */
function PlanChangePanel({
  pendingPlanId,
  offers,
  submission,
}: {
  pendingPlanId: string | null;
  offers: PlanOffer[];
  submission: (intent: string) => SubmissionPhase;
}) {
  const pending =
    offers.find((offer) => offer.planId === pendingPlanId) ?? null;

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="md">
        <Stack gap={4}>
          <Title order={3} size="h6">
            Смена тарифа
          </Title>
          <Text size="sm" c="dimmed">
            Новый тариф начнёт действовать со следующего периода. Сейчас ничего
            не списывается: текущий период уже оплачен.
          </Text>
        </Stack>

        {pending ? (
          <Alert color="blue" title="Запланирована смена тарифа">
            <Stack gap="xs">
              <Text size="sm">
                Со следующего периода: {pending.name} — {pending.priceLabel} /{" "}
                {pending.intervalLabel}.
              </Text>
              <Form method="post">
                <input type="hidden" name="intent" value="clear-plan-change" />
                <Button
                  type="submit"
                  variant="default"
                  size="xs"
                  loading={
                    submission("clear-plan-change").phase === "submitting"
                  }
                >
                  Отменить смену
                </Button>
              </Form>
            </Stack>
          </Alert>
        ) : null}

        <Form method="post">
          <input type="hidden" name="intent" value="schedule-plan-change" />
          <Stack gap="sm">
            <Select
              name="planId"
              label="Тариф на следующий период"
              placeholder="Выберите тариф"
              defaultValue={pendingPlanId ?? undefined}
              data={offers.map((offer) => ({
                value: offer.planId,
                label: offerLabel(offer),
              }))}
            />
            <Button
              type="submit"
              variant="light"
              w="fit-content"
              loading={
                submission("schedule-plan-change").phase === "submitting"
              }
            >
              Запланировать смену
            </Button>
          </Stack>
        </Form>

        <Text size="xs" c="dimmed">
          Чтобы перейти на другой тариф сразу, отмените подписку с перерасчётом
          и оформите новую: неиспользованная часть периода вернётся, скрытых
          списаний нет.
        </Text>
      </Stack>
    </Paper>
  );
}

export default function Billing({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const {
    state,
    view,
    actions,
    notice,
    tiers,
    offers,
    terms,
    resumeTerms,
    legalVersion,
    history,
    refundHistory,
    allowTestPayments,
  } = loaderData;
  const navigation = useNavigation();
  const submission = (intent: string) =>
    submissionPhase(navigation, { path: "/billing", intent });
  // The checkout form doubles as the way to add a working card: a past-due
  // subscriber and a permanent decline both recover through it.
  const addPaymentMethod =
    view.kind === "past_due" || view.kind === "rebind_required";

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Stack gap={2}>
          <Title order={1} size="h3">
            Оплата
          </Title>
          <Text c="dimmed" size="sm">
            Выберите тариф и управляйте тем, сколько, когда и с какого способа
            оплаты будет списано.
          </Text>
        </Stack>

        {actionData?.error ? (
          <Alert color="red" role="alert" title="Оплата не обновлена">
            {actionData.error}
          </Alert>
        ) : null}

        {actionData?.ok && !actionData.confirmationUrl ? (
          <Alert color="green" title="Оплата обновлена">
            {actionData.ok}
          </Alert>
        ) : null}

        {actionData?.confirmationUrl ? (
          <Alert color="blue" title="Страница оплаты готова">
            <Stack gap="xs">
              <Text size="sm">
                Перейдите на защищённую страницу оплаты ЮKassa, чтобы завершить
                покупку.
              </Text>
              <Anchor href={actionData.confirmationUrl}>
                Перейти на страницу оплаты
              </Anchor>
              <ContinueToProvider url={actionData.confirmationUrl} />
            </Stack>
          </Alert>
        ) : null}

        {view.kind !== "free" ? (
          <SubscriberPanel
            view={view}
            actions={actions}
            state={state}
            notice={notice}
            offers={offers}
            submission={submission}
            resumeTerms={resumeTerms}
          />
        ) : null}

        {actions.canCheckout ? (
          <Stack gap="md">
            {actions.showFreeCard ? <FreeCard /> : null}
            <StartSubscription
              tiers={tiers}
              terms={terms}
              legalVersion={legalVersion}
              title={
                addPaymentMethod
                  ? "Добавить новый способ оплаты"
                  : "Оформить подписку"
              }
              submission={submission}
            />
          </Stack>
        ) : null}

        <Stack gap="sm">
          <Title order={2} size="h5">
            История платежей
          </Title>
          {history.length > 0 ? (
            history.map((entry) => (
              <Group key={entry.id} justify="space-between" wrap="wrap" gap={4}>
                <Text size="sm" style={{ minWidth: 0 }}>
                  {formatRuDate(entry.createdAt)} ·{" "}
                  {paymentKindLabel(entry.kind)}
                  {entry.isTest && !allowTestPayments ? " · тест" : ""}
                </Text>
                <Text size="sm" c="dimmed" style={{ minWidth: 0 }}>
                  {entry.amountLabel} · {paymentStatusLabel(entry.status)}
                </Text>
              </Group>
            ))
          ) : (
            <Text size="sm" c="dimmed">
              Платежей пока нет. После первой оплаты здесь появятся дата, сумма
              и статус.
            </Text>
          )}
        </Stack>

        {refundHistory.length > 0 ? (
          <Stack gap="sm">
            <Title order={2} size="h5">
              Возвраты
            </Title>
            {refundHistory.some((entry) => entry.status === "pending") ? (
              <Text size="sm" c="dimmed">
                Возврат в ожидании повторяется автоматически. Деньги ещё не
                поступили на карту.
              </Text>
            ) : null}
            {refundHistory.map((entry) => (
              <Group key={entry.id} justify="space-between" wrap="wrap" gap={4}>
                <Text size="sm" style={{ minWidth: 0 }}>
                  {formatRuDate(entry.createdAt)} · возврат
                </Text>
                <Text size="sm" c="dimmed" style={{ minWidth: 0 }}>
                  {entry.amountLabel} · {refundStatusLabel(entry.status)}
                </Text>
              </Group>
            ))}
          </Stack>
        ) : null}
      </Stack>
    </Container>
  );
}
