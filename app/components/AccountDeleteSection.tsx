import { Button, Checkbox, PasswordInput, Stack } from "@mantine/core";
import { Form } from "react-router";

import type { DeletionPhase } from "../lib/auth/account-phase";
import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/** Account deletion, with the confirmation each credential state requires. */
export function AccountDeleteSection({
  deletion,
  changesPassword,
  submission,
}: {
  deletion: DeletionPhase;
  changesPassword: boolean;
  submission: (intent: string) => SubmissionPhase;
}) {
  return (
    <Section
      title="Удаление аккаунта"
      description={
        deletion.phase === "blocked"
          ? "Пока действует доступ Про, удаление будет отклонено. Отмените подписку или дождитесь окончания оплаченного периода."
          : changesPassword
            ? "Аккаунт и все сессии будут удалены сразу."
            : "Аккаунт и все сессии будут удалены сразу. В целях безопасности может потребоваться войти заново."
      }
    >
      <Form method="post">
        <input type="hidden" name="intent" value="delete" />
        <Stack gap="md">
          {changesPassword ? (
            <PasswordInput
              label="Пароль для удаления аккаунта"
              name="password"
              autoComplete="current-password"
              required
            />
          ) : (
            <Checkbox
              name="confirmDelete"
              value="yes"
              label="Я понимаю, что это нельзя отменить."
              required
            />
          )}
          <Button
            type="submit"
            color="red"
            variant="light"
            w="fit-content"
            loading={submission("delete").phase === "submitting"}
          >
            Удалить аккаунт
          </Button>
        </Stack>
      </Form>
    </Section>
  );
}
