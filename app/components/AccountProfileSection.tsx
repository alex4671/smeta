import { Avatar, Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { Form } from "react-router";

import type { SubmissionPhase } from "../lib/utils/forms";
import { Section } from "./Section";

/** The display-name and avatar forms. */
export function AccountProfileSection({
  name,
  avatarUrl,
  avatarMaxKb,
  submission,
}: {
  name: string;
  avatarUrl: string | null;
  avatarMaxKb: number;
  submission: (intent: string) => SubmissionPhase;
}) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  return (
    <Section
      title="Профиль"
      description="Имя и аватар, которые показываются в панели управления."
    >
      <Stack gap="lg">
        <Stack gap="sm">
          <Text fw={500}>Аватар</Text>
          <Group gap="md" align="center" wrap="wrap">
            <Avatar
              src={avatarUrl ?? undefined}
              alt="Аватар профиля"
              size={72}
              radius="xl"
            >
              {initial}
            </Avatar>
            {avatarUrl ? (
              <Form method="post">
                <input type="hidden" name="intent" value="delete-avatar" />
                <Button
                  type="submit"
                  variant="light"
                  color="red"
                  size="sm"
                  loading={submission("delete-avatar").phase === "submitting"}
                >
                  Удалить аватар
                </Button>
              </Form>
            ) : null}
          </Group>
          <Form method="post" encType="multipart/form-data">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="upload-avatar" />
              <Text
                component="label"
                htmlFor="account-avatar-file"
                size="sm"
                fw={500}
              >
                Новый файл
              </Text>
              <input
                id="account-avatar-file"
                type="file"
                name="avatar"
                accept="image/png,image/jpeg"
                required
              />
              <Text size="xs" c="dimmed">
                PNG или JPEG до {avatarMaxKb} КБ.
              </Text>
              <Group justify="flex-end">
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  loading={submission("upload-avatar").phase === "submitting"}
                >
                  Загрузить аватар
                </Button>
              </Group>
            </Stack>
          </Form>
        </Stack>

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
      </Stack>
    </Section>
  );
}
