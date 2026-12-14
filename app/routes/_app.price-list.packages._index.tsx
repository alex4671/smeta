import {
  Anchor,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Stack,
  Text,
} from "@mantine/core";
import IconPackage from "@tabler/icons-react/icons/IconPackage";
import { Link } from "react-router";

import type { Route } from "./+types/_app.price-list.packages._index";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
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
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Пакеты работ"
          description="Типовые наборы — «ванная под ключ», «электрика» — вставляются в смету одной кнопкой."
          actions={
            <>
              <Button component={Link} to="/price-list" variant="default">
                К прайс-листу
              </Button>
              <Button component={Link} to="/price-list/packages/new">
                Новый пакет
              </Button>
            </>
          }
        />

        {packages.length === 0 ? (
          <EmptyState
            icon={<IconPackage size={22} stroke={1.75} />}
            title="Пакетов пока нет"
            description="Создайте пакет вручную или сохраните раздел сметы как пакет — строки и цены запомнятся на момент сохранения."
            actions={
              <Button
                component={Link}
                to="/price-list/packages/new"
                variant="default"
              >
                Создать пакет
              </Button>
            }
          />
        ) : (
          <DataPanel
            title="Список"
            description="Откройте пакет, чтобы изменить состав и количества."
          >
            <Stack gap={0}>
              {packages.map((item, index) => (
                <Box key={item.id}>
                  {index === 0 ? null : <Divider />}
                  <Stack gap="xs" py="sm">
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
                          size="sm"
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
                        Пакет хранит собственные цены: правка прайса не меняет
                        уже сохранённые сметы.
                      </Text>
                    </Group>
                  </Stack>
                </Box>
              ))}
            </Stack>
          </DataPanel>
        )}
      </PageGrid>
    </PageShell>
  );
}
