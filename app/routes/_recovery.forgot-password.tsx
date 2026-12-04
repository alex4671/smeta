import { Anchor, Button, Stack, Text, TextInput, Title } from "@mantine/core";
import { data, Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/_recovery.forgot-password";
import { Notification } from "../components/Notification";
import {
  requestPasswordReset,
  requestPasswordResetPhase,
} from "../lib/auth/password-reset.server";
import { isSubmittingTo } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Забыли пароль – Смета" },
    {
      name: "description",
      content: "Запросите ссылку для сброса пароля",
    },
    { name: "robots", content: "noindex, follow" },
  ];
}

export async function action({ request }: Route.ActionArgs) {
  const result = await requestPasswordReset(request, await request.formData());

  return data(
    { ...result.data, phase: requestPasswordResetPhase(result.data) },
    { status: result.status },
  );
}

export default function ForgotPassword({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const isSubmitting = isSubmittingTo(navigation, "/forgot-password");
  // A refused request names no phase; the form's error copy is the only
  // thing to render then.
  const requestPhase = actionData?.phase ?? null;
  const requestFailed = Boolean(actionData) && requestPhase === null;

  return (
    <Stack gap="lg">
      <Stack gap={4}>
        <Title order={1} size="h3">
          Забыли пароль?
        </Title>
        <Text c="dimmed" size="sm">
          Укажите электронную почту, и мы пришлём ссылку для выбора нового
          пароля.
        </Text>
      </Stack>

      {requestPhase?.phase === "requested" ? (
        <Notification
          type="success"
          title="Проверьте почту"
          message="Если аккаунт с таким адресом существует, мы отправили ссылку для сброса. Ссылка действует 30 минут."
          resetKey={actionData}
        />
      ) : null}

      {requestFailed ? (
        <Notification
          type="error"
          title="Не удалось отправить ссылку"
          message={actionData?.error ?? ""}
          resetKey={actionData}
        />
      ) : null}

      <Form method="post">
        <Stack gap="md">
          <TextInput
            label="Электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={actionData?.email ?? ""}
            required
          />
          <Button type="submit" fullWidth loading={isSubmitting}>
            Отправить ссылку
          </Button>
        </Stack>
      </Form>

      <Text c="dimmed" size="sm">
        Вспомнили пароль?{" "}
        <Anchor component={Link} to="/login">
          Вернуться ко входу
        </Anchor>
      </Text>
    </Stack>
  );
}
