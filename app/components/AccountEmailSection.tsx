import {
  Badge,
  Button,
  Divider,
  Group,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { Form } from "react-router";

import type { AccountVerificationPhase } from "../lib/auth/verification-phase";
import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/** The address, its verification state, and the change-and-resend forms. */
export function AccountEmailSection({
  email,
  verification,
  submission,
}: {
  email: string;
  verification: AccountVerificationPhase;
  submission: (intent: string) => SubmissionPhase;
}) {
  return (
    <Section
      title="Электронная почта"
      description="Для смены адреса нужно подтвердить новый адрес."
    >
      <Group gap="xs">
        <Text size="sm">{email}</Text>
        <Badge
          color={verification === "verified" ? "green" : "yellow"}
          variant="light"
        >
          {verification === "verified" ? "Подтверждена" : "Не подтверждена"}
        </Badge>
      </Group>

      {verification !== "verified" ? (
        <Form method="post">
          <input type="hidden" name="intent" value="resend-verification" />
          <Button
            type="submit"
            variant="subtle"
            size="xs"
            w="fit-content"
            loading={submission("resend-verification").phase === "submitting"}
          >
            Отправить письмо повторно
          </Button>
        </Form>
      ) : null}

      <Divider />

      <Form method="post">
        <input type="hidden" name="intent" value="email" />
        <Stack gap="md">
          <TextInput
            label="Новая электронная почта"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
          <Button
            type="submit"
            variant="light"
            w="fit-content"
            loading={submission("email").phase === "submitting"}
          >
            Изменить почту
          </Button>
        </Stack>
      </Form>
    </Section>
  );
}
