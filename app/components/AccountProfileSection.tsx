import { Button, Stack, TextInput } from "@mantine/core";
import { Form } from "react-router";

import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/** The display-name form. */
export function AccountProfileSection({
  name,
  submission,
}: {
  name: string;
  submission: (intent: string) => SubmissionPhase;
}) {
  return (
    <Section
      title="Профиль"
      description="Имя, которое показывается в панели управления."
    >
      <Form method="post">
        <input type="hidden" name="intent" value="profile" />
        <Stack gap="md">
          <TextInput
            label="Имя"
            name="name"
            autoComplete="name"
            defaultValue={name}
          />
          <Button
            type="submit"
            variant="light"
            w="fit-content"
            loading={submission("profile").phase === "submitting"}
          >
            Сохранить имя
          </Button>
        </Stack>
      </Form>
    </Section>
  );
}
