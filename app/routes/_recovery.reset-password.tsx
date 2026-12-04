import {
  Anchor,
  Button,
  PasswordInput,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/_recovery.reset-password";
import { Notification } from "../components/Notification";
import {
  checkResetToken,
  resetPassword,
  resetSubmitPhase,
} from "../lib/auth/password-reset.server";
import { isSubmittingTo } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Новый пароль – Смета" },
    { name: "description", content: "Выберите новый пароль для аккаунта" },
    { name: "robots", content: "noindex, follow" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const token = new URL(request.url).searchParams.get("token");
  // Read-only: checking the row must never consume the one-use token, which
  // stays Better Auth's job inside the submit path.
  const link = await checkResetToken(token);
  return { token, link };
}

export async function action({ request }: Route.ActionArgs) {
  const result = await resetPassword(request, await request.formData());
  const phase = resetSubmitPhase(result.data);

  // Succeeded is terminal: the visitor must sign in with the new password, so
  // the phase never reaches the page.
  if (phase.phase === "succeeded") {
    throw redirect("/login?reset=1");
  }

  return data({ ...result.data, phase }, { status: result.status });
}

export default function ResetPassword({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const isSubmitting = isSubmittingTo(navigation, "/reset-password");
  const fieldErrors = actionData?.fieldErrors;
  const link = loaderData.link;
  // The page renders the link's phase and, after a submit, the action's.
  // A missing token is the one invalid reason without a form to enable.
  const missingToken =
    link.phase === "invalid" && link.reason === "missing-token";
  const invalidLink =
    link.phase === "invalid" && link.reason !== "missing-token";
  const actionPhase = actionData?.phase;
  // A rejected submit for a link the GET already named invalid must not show
  // the same sentence twice: the standing notice is the single copy.
  const showActionError =
    actionPhase?.phase === "submitted" ||
    (actionPhase?.phase === "invalid" && !invalidLink);

  return (
    <Stack gap="lg">
      <Stack gap={4}>
        <Title order={1} size="h3">
          Выберите новый пароль
        </Title>
        <Text c="dimmed" size="sm">
          Не менее 8 символов. На других устройствах потребуется войти заново.
        </Text>
      </Stack>

      {showActionError ? (
        <Notification
          type="error"
          title="Не удалось сбросить пароль"
          message={actionData?.error ?? ""}
          resetKey={actionData}
        />
      ) : null}

      {missingToken ? (
        <Notification
          type="error"
          title="Недействительная ссылка"
          message="В ссылке для сброса нет токена. Запросите новую ссылку ниже."
        />
      ) : null}

      {/*
        The explicit invalid-link notice. The form below stays enabled because
        the recovery link is validated again on submit, and a visitor who has
        already started typing must not lose the attempt. This standing notice
        is the only copy of the sentence; the action's matching rejection does
        not re-render it.
      */}
      {invalidLink ? (
        <Notification
          type="error"
          title="Недействительная ссылка"
          message="Ссылка для сброса недействительна или истекла. Запросите новую."
        />
      ) : null}

      {!missingToken ? (
        <Form method="post">
          <Stack gap="md">
            <input type="hidden" name="token" value={loaderData.token ?? ""} />
            <PasswordInput
              label="Новый пароль"
              name="password"
              autoComplete="new-password"
              error={fieldErrors?.password}
              required
            />
            <PasswordInput
              label="Подтвердите новый пароль"
              name="confirmPassword"
              autoComplete="new-password"
              error={fieldErrors?.confirmPassword}
              required
            />
            <Button type="submit" fullWidth loading={isSubmitting}>
              Сохранить новый пароль
            </Button>
          </Stack>
        </Form>
      ) : null}

      <Text c="dimmed" size="sm">
        <Anchor component={Link} to="/forgot-password">
          Запросить новую ссылку
        </Anchor>
      </Text>
    </Stack>
  );
}
