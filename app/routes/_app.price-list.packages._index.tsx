import {
  Anchor,
  Badge,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_app.price-list.packages._index";
import { requireUser } from "../lib/auth/session.server";
import { formatRub } from "../lib/utils/money";
import { listPricePackages } from "../lib/price-list/packages.server";

export function meta() {
  return [
    { title: "Пакеты работ – Смета" },
    {
      name: "description",
      content:
        "Готовые наборы работ, которые вставляются в смету одной кнопкой",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);

  return { packages: await listPricePackages(user.id) };
}

export default function PricePackages({ loaderData }: Route.ComponentProps) {
  const { packages } = loaderData;

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Пакеты работ
            </Title>
            <Text c="dimmed" size="sm">
              Типовые наборы — «ванная под ключ», «электрика» — вставляются в
              смету одной кнопкой.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/price-list"
              variant="default"
              style={{ minHeight: 44 }}
            >
              К прайс-листу
            </Button>
            <Button
              component={Link}
              to="/price-list/packages/new"
              style={{ minHeight: 44 }}
            >
              Новый пакет
            </Button>
          </Group>
        </Group>

        {packages.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack align="flex-start" gap="sm">
              <Title order={2} size="h5">
                Пакетов пока нет
              </Title>
              <Text size="sm" c="dimmed">
                Создайте пакет вручную или сохраните раздел сметы как пакет —
                строки и цены запомнятся на момент сохранения.
              </Text>
              <Button
                component={Link}
                to="/price-list/packages/new"
                variant="default"
                style={{ minHeight: 44 }}
              >
                Создать пакет
              </Button>
            </Stack>
          </Paper>
        ) : (
          <Stack gap="sm">
            {packages.map((item) => (
              <Paper key={item.id} withBorder p="md" radius="md">
                <Stack gap="xs">
                  <Group
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="sm"
                  >
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Anchor
                        component={Link}
                        to={"/price-list/packages/" + item.id}
                        fw={600}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {item.name}
                      </Anchor>
                      {item.description ? (
                        <Text
                          size="sm"
                          c="dimmed"
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {item.description}
                        </Text>
                      ) : null}
                    </Stack>
                    <Badge variant="light" color="gray">
                      Строк: {item.lineCount} · {formatRub(item.totalMinor)}
                    </Badge>
                  </Group>
                  <Group gap="md" wrap="wrap">
                    {item.category ? (
                      <Text size="sm" c="dimmed">
                        Категория: {item.category}
                      </Text>
                    ) : null}
                    <Text size="xs" c="dimmed">
                      Пакет хранит собственные цены: правка прайса не меняет уже
                      сохранённые сметы.
                    </Text>
                  </Group>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </Stack>
    </Container>
  );
}
