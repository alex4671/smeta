import { Button, PasswordInput, Stack } from "@mantine/core";
import { Form } from "react-router";

import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/** The set-or-change password form; the current password is only asked for
 * when the account already has one. */
export function AccountPasswordSection({
  changesPassword,
  fieldErrors,
  submission,
}: {
  changesPassword: boolean;
  fieldErrors?: { newPassword?: string; confirmPassword?: string };
  submission: (intent: string) => SubmissionPhase;
}) {
  return (
    <Section
      title="Пароль"
      description={
        changesPassword
          ? "После смены пароля все остальные устройства будут разлогинены."
          : "У этого аккаунта пока нет пароля. Задайте его, чтобы входить по почте и паролю."
      }
    >
      <Form method="post">
        <input type="hidden" name="intent" value="password" />
        <Stack gap="md">
          {changesPassword ? (
            <PasswordInput
              label="Текущий пароль"
              name="currentPassword"
              autoComplete="current-password"
              required
            />
          ) : null}
          <PasswordInput
            label="Новый пароль"
            name="newPassword"
            autoComplete="new-password"
            error={fieldErrors?.newPassword}
            required
          />
          <PasswordInput
            label="Подтвердите новый пароль"
            name="confirmPassword"
            autoComplete="new-password"
            error={fieldErrors?.confirmPassword}
            required
          />
          <Button
            type="submit"
            variant="light"
            w="fit-content"
            loading={submission("password").phase === "submitting"}
          >
            {changesPassword ? "Обновить пароль" : "Задать пароль"}
          </Button>
        </Stack>
      </Form>
    </Section>
  );
}
