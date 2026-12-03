import { Container, Stack, Text, Title } from "@mantine/core";
import { data, useNavigation } from "react-router";

import type { Route } from "./+types/_app.account";
import { AccountBillingSection } from "../components/AccountBillingSection";
import { AccountDataSection } from "../components/AccountDataSection";
import { AccountDeleteSection } from "../components/AccountDeleteSection";
import { AccountEmailSection } from "../components/AccountEmailSection";
import { AccountNotificationsSection } from "../components/AccountNotificationsSection";
import { AccountPasswordSection } from "../components/AccountPasswordSection";
import { AccountProfileSection } from "../components/AccountProfileSection";
import { AccountSessionsSection } from "../components/AccountSessionsSection";
import { Notification } from "../components/Notification";
import { accountPhases } from "../lib/auth/account-phase";
import { currentEmailChangePhase } from "../lib/auth/email-change-phase";
import {
  listSessionsForUser,
  runAccountAction,
  userHasPassword,
} from "../lib/auth/account.server";
import { refreshSession, requireSession } from "../lib/auth/session.server";
import { accountVerificationPhase } from "../lib/auth/verification-phase";
import { emailVerificationRequired } from "../lib/auth/verification-policy.server";
import {
  billingView,
  cancellationNotice,
} from "../lib/billing/billing-view.server";
import { billingConfig } from "../lib/billing/config.server";
import { autopaymentConsentLabel } from "../lib/billing/consent.server";
import { formatRub } from "../lib/billing/plans.server";
import { getBillingState } from "../lib/billing/subscription.server";
import { getNotificationPreferences } from "../lib/notifications/preferences.server";
import { telegramConfig } from "../lib/telegram/config.server";
import { getTelegramLinkStatus } from "../lib/telegram/link.server";
import { submissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Аккаунт – Смета" },
    { name: "description", content: "Управляйте аккаунтом и сессиями" },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const session = requireSession(context);
  const telegram = telegramConfig();
  const [
    sessions,
    hasPassword,
    billing,
    notificationPreferences,
    telegramLink,
  ] = await Promise.all([
    listSessionsForUser(session.user.id, session.session.token),
    userHasPassword(session.user.id),
    getBillingState(session.user.id),
    getNotificationPreferences(session.user.id),
    getTelegramLinkStatus(session.user.id),
  ]);

  // The page renders these two machines, not the booleans behind them. The
  // deletion phase is the same rule prepareAccountDeletion applies on submit.
  const phases = accountPhases({
    hasPassword,
    hasProAccess: billing.hasProAccess,
    hasSubscription: billing.status !== "free",
  });
  // The same view the billing page renders: the badge, the owned details and
  // every control come from one union, so the two pages cannot disagree.
  const { view, actions } = billingView(billing, {
    allowTestPayments: billingConfig().allowTestPayments,
  });
  const ownedRefunds = billing.refunds;
  // The cancellation notice is one derivation shared with the billing page.
  const notice = cancellationNotice(view);

  return {
    user: session.user,
    sessions,
    password: phases.password,
    deletion: phases.deletion,
    // The account row still holds the address the visitor signed in with until
    // the change link is confirmed. The action names `change_requested` and
    // /verify-email names `confirmed`; the page starts from this phase.
    emailChange: currentEmailChangePhase(),
    verification: accountVerificationPhase(session.user, {
      verificationRequired: emailVerificationRequired,
    }),
    billing,
    view,
    actions,
    notice,
    resumeTerms: autopaymentConsentLabel(),
    notificationPreferences,
    telegram: {
      linked: telegramLink.linked,
      username: telegramLink.username,
      botUsername: telegram.botUsername,
      codeTtlMinutes: Math.max(1, Math.round(telegram.linkCodeTtlMs / 60_000)),
    },
    // Formatted in the loader: the .server module stays out of the client
    // bundle, exactly like the billing page's price labels.
    refundHistory: ownedRefunds.map((entry) => ({
      id: entry.id,
      amountLabel: formatRub(entry.amountMinor),
      status: entry.status,
    })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const session = requireSession(context);
  const outcome = await runAccountAction(
    request,
    await request.formData(),
    session,
  );

  // A mutation may have changed the user the middleware read before it ran.
  // The loaders below render in this same request; without this they would
  // paint the pre-action name or address.
  await refreshSession(context, request);

  if (outcome.type === "redirect") {
    throw outcome.response;
  }

  return data(outcome.data, {
    status: outcome.status,
    headers: outcome.headers,
  });
}

export default function Account({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const {
    user,
    sessions,
    password,
    deletion,
    verification,
    billing,
    view,
    actions,
    notice,
    resumeTerms,
    notificationPreferences,
    telegram,
    refundHistory,
  } = loaderData;
  const changesPassword = password.phase === "change";
  const navigation = useNavigation();
  // Every form on this page posts to the same route, so each button reads its
  // own intent's phase and only the form in flight shows a loading state.
  const submission = (intent: string) =>
    submissionPhase(navigation, { path: "/account", intent });

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Stack gap={2}>
          <Title order={1} size="h3">
            Аккаунт
          </Title>
          <Text c="dimmed" size="sm">
            Ваш профиль, данные для входа и активные сессии.
          </Text>
        </Stack>

        {actionData?.ok ? (
          <Notification
            type="success"
            message={actionData.ok}
            resetKey={actionData}
          />
        ) : null}

        {actionData?.error ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <AccountBillingSection
          billing={billing}
          view={view}
          actions={actions}
          notice={notice}
          resumeTerms={resumeTerms}
          refundHistory={refundHistory}
          submission={submission}
        />

        <AccountProfileSection name={user.name} submission={submission} />

        <AccountEmailSection
          email={user.email}
          verification={verification}
          submission={submission}
        />

        <AccountNotificationsSection
          preferences={notificationPreferences}
          telegram={telegram}
          code={actionData?.telegramCode}
          submission={submission}
        />

        <AccountPasswordSection
          changesPassword={changesPassword}
          fieldErrors={actionData?.fieldErrors}
          submission={submission}
        />

        <AccountSessionsSection sessions={sessions} submission={submission} />

        <AccountDataSection />

        <AccountDeleteSection
          deletion={deletion}
          changesPassword={changesPassword}
          submission={submission}
        />
      </Stack>
    </Container>
  );
}
