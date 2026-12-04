import {
  Anchor,
  Button,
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
import type { Route } from "./+types/_auth.login";
import { Notification } from "../components/Notification";
import { YandexSignInButton } from "../components/YandexSignInButton";
import {
  runSignIn,
  type SignInPhase,
} from "../lib/auth/credential-flow.server";
import {
  runResendVerification,
  type ResendVerificationActionData,
  type ResendVerificationPhase,
} from "../lib/auth/email-verification.server";
import { oauthStatusMessage } from "../lib/auth/oauth-errors";
import { authRedirect } from "../lib/auth/session-response.server";
import { safeNextPath } from "../lib/auth/urls";
import { submissionPhase } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Вход – Смета" },
    { name: "description", content: "Войдите в панель управления" },
    { name: "robots", content: "noindex, follow" },
  ];
}

/**
 * A lead magnet may send a visitor here from an audit summary. The destination
 * is echoed through a hidden field and applied only after a successful sign-in,
 * so the free summary does not lose the report it is selling.
 */
export function loader({ request }: Route.LoaderArgs) {
  return {
    next: safeNextPath(new URL(request.url).searchParams.get("next")),
  };
}

/**
 * The credential flow owns validation, the Better Auth call, error mapping
 * and the cookie-carrying redirect; this route only renders the result. The
 * one extra intent exists because an unconfirmed account cannot sign in and
 * therefore cannot reach the resend control on the account page.
 */
export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();

  if (formData.get("intent") === "resend-verification") {
    const run = await runResendVerification(request, formData);
    return data(
      {
        signIn: null,
        signInPhase: null,
        resend: run.result.data,
        resendPhase: run.phase,
      },
      { status: run.result.status },
    );
  }

  const next =
    safeNextPath(formData.get("next")) ??
    safeNextPath(new URL(request.url).searchParams.get("next"));
  const run = await runSignIn(request, formData);

  if (run.result.type === "redirect") {
    throw next ? authRedirect(next, run.result.response) : run.result.response;
  }

  return data(
    {
      signIn: run.result.data,
      signInPhase: run.phase,
      resend: null,
      resendPhase: null,
    },
    { status: run.result.status },
  );
}

/** The page-level notices: notes about a finished flow and sign-in errors. */
function LoginNotices({
  justReset,
  justSignedUp,
  oauthMessage,
  signInPhase,
  actionData,
}: {
  justReset: boolean;
  justSignedUp: boolean;
  oauthMessage: string | null;
  signInPhase: SignInPhase;
  actionData: Route.ComponentProps["actionData"];
}) {
  return (
    <>
      {justReset ? (
        <Notification
          type="success"
          title="Пароль обновлён"
          message="Войдите с новым паролем."
        />
      ) : null}

      {justSignedUp ? (
        <Notification
          type="info"
          title="Подтвердите почту"
          message="Мы отправили ссылку для подтверждения на этот адрес — письмо может прийти в течение минуты. Откройте её и войдите. Если аккаунт у вас уже есть, просто войдите ниже."
        />
      ) : null}

      {oauthMessage ? (
        <Notification
          type="error"
          title="Не удалось войти через Яндекс"
          message={oauthMessage}
        />
      ) : null}

      {signInPhase.phase === "validation_error" ||
      signInPhase.phase === "rate_limited" ||
      signInPhase.phase === "auth_error" ||
      signInPhase.phase === "unverified" ? (
        <Notification
          type="error"
          title="Не удалось войти"
          message={signInPhase.error}
          resetKey={actionData}
        />
      ) : null}
    </>
  );
}

/**
 * The resend form, shown once a sign-in says the address is unconfirmed (or
 * after a resend attempt). It is the only way to ask again without a session.
 */
function ResendVerificationForm({
  show,
  defaultEmail,
  submitting,
  phase,
  actionData,
}: {
  show: boolean;
  defaultEmail: string;
  submitting: boolean;
  phase: ResendVerificationPhase;
  actionData: Route.ComponentProps["actionData"];
}) {
  if (!show) return null;

  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        Нужна новая ссылка для подтверждения?
      </Text>
      <Form method="post">
        <Stack gap="sm">
          <input type="hidden" name="intent" value="resend-verification" />
          <TextInput
            label="Электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={defaultEmail}
            required
          />
          <Button type="submit" variant="default" loading={submitting}>
            Отправить письмо повторно
          </Button>
        </Stack>
      </Form>
      {phase.phase === "sent" ? (
        <Notification
          type="success"
          message="Если этому адресу нужно подтверждение, новое письмо уже в пути."
          resetKey={actionData}
        />
      ) : null}
      {phase.phase === "invalid_email" ||
      phase.phase === "rate_limited" ||
      phase.phase === "delivery_failed" ? (
        <Notification
          type="error"
          message={phase.error}
          resetKey={actionData}
        />
      ) : null}
    </Stack>
  );
}

export default function Login({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const authLayout =
    useRouteLoaderData<typeof authLayoutLoader>("routes/_auth");
  // Two forms post to this route, so each button reads its own phase. Both
  // carry an intent in a hidden field: the action still signs in for anything
  // that is not the resend intent, so an older client without the field works.
  const signInSubmitting =
    submissionPhase(navigation, { path: "/login", intent: "sign-in" }).phase ===
    "submitting";
  const resendSubmitting =
    submissionPhase(navigation, {
      path: "/login",
      intent: "resend-verification",
    }).phase === "submitting";
  const justReset = searchParams.get("reset") === "1";
  const justSignedUp = searchParams.get("verify") === "1";
  const demoHandoff = searchParams.get("demo") === "1";
  const oauthMessage = oauthStatusMessage(
    searchParams.get("oauth"),
    searchParams.get("error"),
  );
  const signInData = actionData?.signIn;
  const resendData: ResendVerificationActionData | null | undefined =
    actionData?.resend;
  // No submit yet is its own state: idle. The phase is carried by the action
  // payload; `success` never renders because the action throws its redirect.
  const signInPhase = actionData?.signInPhase ?? { phase: "idle" as const };
  const resendPhase = actionData?.resendPhase ?? { phase: "idle" as const };
  const showResendForm =
    signInPhase.phase === "unverified" || resendPhase.phase !== "idle";

  return (
    <Stack gap="lg">
      <Stack gap={4}>
        <Title order={1} size="h3">
          Вход
        </Title>
        <Text c="dimmed" size="sm">
          {authLayout?.yandexEnabled
            ? "Войдите по электронной почте и паролю или продолжите с Яндексом."
            : "Войдите с адресом электронной почты и паролем, указанными при регистрации."}
        </Text>
      </Stack>

      {demoHandoff ? (
        <Notification
          type="info"
          title="Демо-смета останется в браузере"
          message="После входа откройте панель управления и создайте смету из демо в один клик — вводить всё заново не нужно."
        />
      ) : null}

      <LoginNotices
        justReset={justReset}
        justSignedUp={justSignedUp}
        oauthMessage={oauthMessage}
        signInPhase={signInPhase}
        actionData={actionData}
      />

      <ResendVerificationForm
        show={showResendForm}
        defaultEmail={signInData?.email ?? resendData?.email ?? ""}
        submitting={resendSubmitting}
        phase={resendPhase}
        actionData={actionData}
      />

      {authLayout?.yandexEnabled ? (
        <>
          <YandexSignInButton />
          <Divider label="или" labelPosition="center" />
        </>
      ) : null}

      <Form method="post">
        <Stack gap="md">
          <input type="hidden" name="intent" value="sign-in" />
          <input type="hidden" name="next" value={loaderData.next ?? ""} />
          <TextInput
            label="Электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={signInData?.email ?? ""}
            required
          />
          <PasswordInput
            label="Пароль"
            name="password"
            autoComplete="current-password"
            required
          />
          <Anchor
            component={Link}
            to="/forgot-password"
            size="sm"
            w="fit-content"
          >
            Забыли пароль?
          </Anchor>
          <Button type="submit" fullWidth loading={signInSubmitting}>
            Войти
          </Button>
        </Stack>
      </Form>

      <Text c="dimmed" size="sm">
        Впервые здесь?{" "}
        <Anchor component={Link} to="/signup">
          Создать аккаунт
        </Anchor>
      </Text>
    </Stack>
  );
}
