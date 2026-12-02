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
} from "react-router";

import type { loader as authLayoutLoader } from "./_auth";
import type { Route } from "./+types/_auth.signup";
import { Notification } from "../components/Notification";
import { YandexSignInButton } from "../components/YandexSignInButton";
import { runSignUp } from "../lib/auth/credential-flow.server";
import { isSubmittingTo } from "../lib/utils/forms";

export function meta() {
  return [
    { title: "Регистрация – Starter" },
    { name: "description", content: "Создайте аккаунт в приложении" },
  ];
}

/**
 * The credential flow owns parsing, validation, the Better Auth call, error
 * mapping and the cookie-carrying redirect; this route only renders the result.
 */
export async function action({ request }: Route.ActionArgs) {
  const run = await runSignUp(request, await request.formData());

  if (run.result.type === "redirect") {
    throw run.result.response;
  }

  return data(
    { phase: run.phase, result: run.result.data },
    { status: run.result.status },
  );
}

export default function Signup({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const authLayout =
    useRouteLoaderData<typeof authLayoutLoader>("routes/_auth");
  const isSubmitting = isSubmittingTo(navigation, "/signup");
  // Every branch is one named phase; the legacy action data supplies the copy
  // and the typed values. `active` and `verification_required` never render:
  // the action throws their redirect.
  const phase = actionData?.phase;
  const result = actionData?.result;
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
          <TextInput
            label="Имя"
            description="Необязательно. Если оставить пустым, будет показано «Аноним»."
            name="name"
            autoComplete="name"
            defaultValue={result?.name ?? ""}
          />
          <TextInput
            label="Электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={result?.email ?? ""}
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
