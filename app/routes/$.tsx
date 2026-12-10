import {
  Anchor,
  Button,
  Container,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Link } from "react-router";

import { MarketingShell } from "../components/marketing/MarketingShell";

/**
 * Catch-all route for unmatched URLs. Returning a 404 from the loader keeps
 * the page inside the router layout while still answering with a real 404
 * status (instead of a 200 that merely looks like "not found").
 */
export function loader() {
  return data(null, { status: 404 });
}

export function meta() {
  return [
    { title: "Страница не найдена – Смета" },
    { name: "robots", content: "noindex, follow" },
  ];
}

export default function NotFound() {
  return (
    <MarketingShell>
      <Container size="md" py={{ base: 48, sm: 96 }}>
        <Stack gap="md" align="flex-start">
          <Title order={1}>404</Title>
          <Text c="dimmed">Запрошенная страница не найдена.</Text>
          <Text c="dimmed">
            Ссылка устарела или в адресе опечатка. Сметы, шаблоны и проверка
            сметы доступны из меню.
          </Text>
          <Group gap="sm" mt="sm">
            <Button component={Link} to="/" variant="filled" color="dark">
              На главную
            </Button>
            <Button component={Link} to="/audit" variant="default">
              Проверить смету
            </Button>
          </Group>
          <Text size="sm" c="dimmed">
            Открываете ссылку заказчика? Попросите исполнителя отправить новую —
            старые ссылки можно отозвать.
          </Text>
          <Anchor component={Link} to="/shablony" size="sm">
            Шаблоны смет
          </Anchor>
        </Stack>
      </Container>
    </MarketingShell>
  );
}
