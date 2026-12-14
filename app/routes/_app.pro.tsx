import { Button, Group, List, Stack, Text } from "@mantine/core";
import { data, Link } from "react-router";

import type { Route } from "./+types/_app.pro";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageShell } from "../components/layout/PageShell";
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
      <PageShell>
        <PageGrid>
          <DataPanel title="Требуется платный тариф">
            <Stack gap="md">
              <Text size="sm">
                Это рабочее пространство входит в платные тарифы. Бесплатный
                аккаунт продолжает работать во всех остальных разделах.
              </Text>
              <Button component={Link} to="/billing" size="sm" w="fit-content">
                Посмотреть тариф Про
              </Button>
            </Stack>
          </DataPanel>
        </PageGrid>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <PageGrid>
        <DataPanel title="Рабочее пространство Про">
          <Stack gap="md">
            <Text size="sm">
              Вам доступны согласование сметы с заказчиком, акты и счета,
              онлайн-оплата этапов, себестоимость и маржа, фотоотчёты и история
              версий. Доступ действует до конца оплаченного периода.
            </Text>
            <List size="sm" spacing={4}>
              <List.Item>
                Согласование сметы и публичная ссылка для заказчика.
              </List.Item>
              <List.Item>Акты, счета, договоры и график платежей.</List.Item>
              <List.Item>Онлайн-оплата этапов картой или через СБП.</List.Item>
              <List.Item>
                Материалы, себестоимость и маржа по объектам.
              </List.Item>
            </List>
            <Group gap="sm" wrap="wrap">
              <Button
                component={Link}
                to="/estimates"
                size="sm"
                w="fit-content"
              >
                Перейти к сметам
              </Button>
              <Button
                component={Link}
                to="/billing"
                variant="default"
                size="sm"
                w="fit-content"
              >
                Управлять оплатой
              </Button>
            </Group>
          </Stack>
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
