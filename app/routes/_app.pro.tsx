import {
  Button,
  Container,
  List,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Link } from "react-router";

import type { Route } from "./+types/_app.pro";
import { requireUser } from "../lib/auth/session.server";
import { getEntitlements } from "../lib/billing/entitlement.server";

export function meta() {
  return [
    { title: "Рабочее пространство Про – Смета" },
    {
      name: "description",
      content: "Закрытое рабочее пространство Про для подписчиков",
    },
  ];
}

/**
 * The gated behaviour is decided on the server. A free user gets a rendered
 * 403 page that links to the plan, not a client-side check that could be
 * bypassed or that flashes the content first.
 */
export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const entitlements = await getEntitlements(user.id);
  const pro = entitlements.features.proWorkspace;

  return data({ pro }, { status: pro ? 200 : 403 });
}

export default function ProWorkspace({ loaderData }: Route.ComponentProps) {
  if (!loaderData.pro) {
    return (
      <Container size="sm" py={{ base: "xl", sm: 80 }}>
        <Paper withBorder p="xl" radius="md">
          <Stack gap="md">
            <Title order={1} size="h3">
              Требуется платный тариф
            </Title>
            <Text>
              Это рабочее пространство входит в платные тарифы. Бесплатный
              аккаунт продолжает работать во всех остальных разделах.
            </Text>
            <Button component={Link} to="/billing" w="fit-content">
              Посмотреть тариф Про
            </Button>
          </Stack>
        </Paper>
      </Container>
    );
  }

  return (
    <Container size="sm" py={{ base: "xl", sm: 80 }}>
      <Paper withBorder p="xl" radius="md">
        <Stack gap="md">
          <Title order={1} size="h3">
            Рабочее пространство Про
          </Title>
          <Text>
            Это закрытый раздел. Его загрузчик спросил сервер, есть ли у
            вошедшего пользователя доступ, и только после этого показал
            страницу.
          </Text>
          <List size="sm" spacing={4}>
            <List.Item>Закрытые материалы доступны.</List.Item>
            <List.Item>
              Доступ зависит от подписки и оставшегося оплаченного периода.
            </List.Item>
          </List>
          <Button
            component={Link}
            to="/billing"
            variant="default"
            w="fit-content"
          >
            Управлять оплатой
          </Button>
        </Stack>
      </Paper>
    </Container>
  );
}
