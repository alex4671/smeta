import {
  Anchor,
  Button,
  Checkbox,
  Divider,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import {
  data,
  Form,
  Link,
  useNavigation,
  useRouteLoaderData,
  useSearchParams,
} from "react-router";

import type { loader as authLayoutLoader } from "./_auth";
import type { Route } from "./+types/_auth.signup";
import { Notification } from "../components/Notification";
import { YandexSignInButton } from "../components/YandexSignInButton";
import { audit } from "../lib/auth/audit.server";
import { claimEstimateAudit } from "../lib/ai/audit.server";
import { runSignUp } from "../lib/auth/credential-flow.server";
import { clientIp } from "../lib/auth/rate-limit.server";
import { authRedirect } from "../lib/auth/session-response.server";
import { safeNextPath } from "../lib/auth/urls";
import { recordReferral } from "../lib/growth/referral.server";
import { personalDataConsentLabel } from "../lib/billing/consent.server";
import { signupConsentError } from "../lib/legal/consent";
import { recordSignupConsent } from "../lib/legal/signup-consent.server";
import { currentLegalVersion } from "../lib/legal/version.server";
import { isSubmittingTo } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Регистрация – Смета" },
    { name: "description", content: "Создайте аккаунт в приложении" },
    { name: "robots", content: "noindex, follow" },
  ];
}

export function loader({ request }: Route.LoaderArgs) {
  // A referral link is /signup?ref=CODE. The code is echoed into a hidden
  // field so the form still carries it when the browser posts.
  const referralCode = new URL(request.url).searchParams.get("ref")?.trim();
  const next = safeNextPath(new URL(request.url).searchParams.get("next"));

  return {
    legalVersion: currentLegalVersion(),
    consentText: personalDataConsentLabel(),
    referralCode: referralCode ? referralCode.slice(0, 40) : null,
    next,
  };
}

function formText(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

/**
 * The credential flow owns parsing, validation, the Better Auth call, error
 * mapping and the cookie-carrying redirect. The legal consent is checked here
 * first, before an account exists: a missing consent is a refusal, not a
 * checkbox that the server silently assumes.
 */
export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();
  const consentError = signupConsentError(formData);

  if (consentError) {
    return data(
      {
        consentError,
        name: formText(formData, "name"),
        email: formText(formData, "email"),
      },
      { status: 400 },
    );
  }

  const run = await runSignUp(request, formData);

  if (run.result.type === "redirect") {
    // The account exists at this point. Consent evidence is the point of the
    // form, so a journal write is attempted before the redirect; a failed write
    // is audited and does not undo an account the provider already created.
    if (run.user) {
      try {
        await recordSignupConsent(run.user.id, request);
      } catch (error) {
        audit("sign-up.consent-failed", {
          userId: run.user.id,
          error: error instanceof Error ? error.message : "unknown",
        });
      }

      const referralCode =
        formText(formData, "ref") ||
        new URL(request.url).searchParams.get("ref") ||
        "";

      if (referralCode) {
        try {
          await recordReferral({
            refereeUserId: run.user.id,
            code: referralCode,
            ipAddress: clientIp(request),
            userAgent: request.headers.get("user-agent"),
          });
        } catch (error) {
          // A referral is attribution, not a condition of the account. A
          // failed write is audited and never blocks the signup.
          audit("sign-up.referral-failed", {
            userId: run.user.id,
            error: error instanceof Error ? error.message : "unknown",
          });
        }
      }
    }

    const next =
      safeNextPath(formText(formData, "next")) ??
      safeNextPath(new URL(request.url).searchParams.get("next"));

    if (run.user && next) {
      const auditToken = /^\/audit\/([A-Za-z0-9_-]+)\/full$/.exec(next)?.[1];

      if (auditToken) {
        try {
          await claimEstimateAudit(auditToken, run.user.id);
          audit("audit.signup-completed", { userId: run.user.id });
        } catch (error) {
          // Attribution is not a condition of the account. A failed claim
          // leaves the audit anonymous and the full report still reachable.
          audit("sign-up.failed", {
            userId: run.user.id,
            error: error instanceof Error ? error.message : "unknown",
          });
        }
      }
    }

    if (next && run.phase.phase === "active") {
      throw authRedirect(next, run.result.response);
    }

    throw run.result.response;
  }

  return data(
    { phase: run.phase, result: run.result.data },
    { status: run.result.status },
  );
}

export default function Signup({
  actionData,
  loaderData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const demoHandoff = searchParams.get("demo") === "1";
  const authLayout =
    useRouteLoaderData<typeof authLayoutLoader>("routes/_auth");
  const isSubmitting = isSubmittingTo(navigation, "/signup");
  // Every branch is one named phase; the legacy action data supplies the copy
  // and the typed values. `active` and `verification_required` never render:
  // the action throws their redirect. A missing consent predates the credential
  // flow and carries its own small shape.
  const consentFailure =
    actionData && "consentError" in actionData ? actionData : undefined;
  const runData = actionData && "phase" in actionData ? actionData : undefined;
  const phase = runData?.phase;
  const result = runData?.result;
  const fieldErrors =
    phase?.phase === "field_errors" ? phase.fieldErrors : undefined;
  const accountError =
    phase?.phase === "account_exists" || phase?.phase === "auth_error"
      ? phase.error
      : undefined;
  const accountExists = phase?.phase === "account_exists";

  return (
    <Stack gap="lg">
      <Stack gap={4}>
        <Title order={1} size="h3">
          Создать аккаунт
        </Title>
        <Text c="dimmed" size="sm">
          {authLayout?.yandexEnabled
            ? "Зарегистрируйтесь по электронной почте и паролю или продолжите с Яндексом."
            : "Зарегистрируйтесь по электронной почте и паролю."}
        </Text>
      </Stack>

      {loaderData.referralCode ? (
        <Notification
          type="info"
          title="Вас пригласили"
          message="Приглашение будет учтено после создания аккаунта. Бонус пригласившему начисляется после вашей первой оплаты."
        />
      ) : null}

      {demoHandoff ? (
        <Notification
          type="info"
          title="Демо-смета останется в браузере"
          message="После регистрации откройте панель управления и создайте смету из демо в один клик — вводить всё заново не нужно."
        />
      ) : null}

      {consentFailure ? (
        <Notification
          type="error"
          title="Нужно согласие"
          message={consentFailure.consentError}
          resetKey={actionData}
        />
      ) : null}

      {accountError ? (
        <Notification
          type="error"
          title="Не удалось создать аккаунт"
          message={accountError}
          resetKey={actionData}
          link={
            accountExists
              ? {
                  to: "/login",
                  prefix: "Уже есть аккаунт?",
                  label: "Войти в аккаунт",
                }
              : undefined
          }
        />
      ) : null}

      {authLayout?.yandexEnabled ? (
        <>
          <YandexSignInButton />
          <Divider label="или" labelPosition="center" />
        </>
      ) : null}

      <Form method="post">
        <Stack gap="md">
          <input
            type="hidden"
            name="ref"
            value={loaderData.referralCode ?? ""}
          />
          <input type="hidden" name="next" value={loaderData.next ?? ""} />
          <TextInput
            label="Имя"
            description="Необязательно. Если оставить пустым, будет показано «Аноним»."
            name="name"
            autoComplete="name"
            defaultValue={result?.name ?? consentFailure?.name ?? ""}
          />
          <TextInput
            label="Электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={result?.email ?? consentFailure?.email ?? ""}
            error={fieldErrors?.email}
            required
          />
          <PasswordInput
            label="Пароль"
            name="password"
            autoComplete="new-password"
            error={fieldErrors?.password}
            required
          />
          <Checkbox
            name="consent"
            value="yes"
            required
            label={
              <Stack gap={4}>
                <Text size="sm" component="span">
                  {loaderData.consentText}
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
                    to="/legal/privacy"
                    onClick={(event) => event.stopPropagation()}
                  >
                    политика конфиденциальности
                  </Anchor>
                  ,{" "}
                  <Anchor
                    component={Link}
                    to="/legal/consents/personal-data"
                    onClick={(event) => event.stopPropagation()}
                  >
                    согласие на обработку данных
                  </Anchor>
                  . Версия документов: {loaderData.legalVersion}. Галочка не
                  установлена заранее.
                </Text>
              </Stack>
            }
          />
          <Button type="submit" fullWidth loading={isSubmitting}>
            Создать аккаунт
          </Button>
        </Stack>
      </Form>

      <Text c="dimmed" size="sm">
        Уже есть аккаунт?{" "}
        <Anchor component={Link} to="/login">
          Войти
        </Anchor>
      </Text>
    </Stack>
  );
}
