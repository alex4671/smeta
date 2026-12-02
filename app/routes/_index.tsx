import { Button, Container, Group, Stack, Text, Title } from "@mantine/core";
import IconUser from "@tabler/icons-react/icons/IconUser";
import { data, Link, useFetcher } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_index";

const intentSchema = z.literal("greet");

export function meta() {
  return [
    { title: "Starter" },
    {
      name: "description",
      content: "Стартовое приложение на React Router и Mantine",
    },
  ];
}

/**
 * Server action. Runs on the server for both the hydrated fetcher submit and a
 * plain form POST, so the button works before (and without) hydration.
 */
export async function action({ request }: Route.ActionArgs) {
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    throw data("Неизвестное действие", { status: 400 });
  }

  return { message: "Привет от сервера." };
}

export default function Index({ actionData }: Route.ComponentProps) {
  const fetcher = useFetcher<typeof action>();
  const isSubmitting = fetcher.state === "submitting";

  // Two submissions reach this route: the hydrated fetcher (fetcher.data) and a
  // no-JavaScript document POST (actionData). A submission in flight clears the
  // previous result, so the output always describes the last completed POST.
  // fetcher.data wins when both exist because it can only be newer.
  const result: { message: string } | undefined = isSubmitting
    ? undefined
    : (fetcher.data ?? actionData);

  return (
    <Container size="xl" py="xl">
      <Stack gap="sm">
        <Title order={1}>Starter</Title>
        <Text c="dimmed">React Router с файловыми маршрутами и Mantine.</Text>
        <IconUser stroke={2} />

        <Group>
          <Button component={Link} to="/dashboard">
            Перейти в панель управления
          </Button>
          <Button component={Link} to="/login" variant="default">
            Войти
          </Button>
        </Group>

        <fetcher.Form method="post">
          <Button
            type="submit"
            name="intent"
            value="greet"
            loading={isSubmitting}
          >
            Поздороваться
          </Button>
        </fetcher.Form>

        {result ? (
          <Text component="output" aria-live="polite">
            {result.message}
          </Text>
        ) : null}
      </Stack>
    </Container>
  );
}
