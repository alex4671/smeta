import {
  Badge,
  Button,
  CopyButton,
  Divider,
  Group,
  Stack,
  Table,
  Text,
} from "@mantine/core";

import type { Route } from "./+types/_app.invite";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { appLink } from "../lib/auth/urls";
import { requireSession } from "../lib/auth/session.server";
import { listReferrals, referralSummary } from "../lib/growth/referral.server";
import { REFERRAL_REWARD_DAYS } from "../lib/growth/referral";
import { formatRuDate } from "../lib/utils/dates";

export function meta() {
  return [
    { title: "Пригласить коллегу – Смета" },
    {
      name: "description",
      content: "Реферальная ссылка и бонусные дни за приглашённых коллег",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const session = requireSession(context);
  const [summary, referrals] = await Promise.all([
    referralSummary(session.user.id),
    listReferrals(session.user.id),
  ]);

  return {
    summary,
    link: appLink("/signup?ref=" + encodeURIComponent(summary.code)),
    referrals: referrals.map((entry) => ({
      id: entry.id,
      status: entry.status,
      createdAt: formatRuDate(entry.createdAt),
      rewardedAt: entry.rewardedAt ? formatRuDate(entry.rewardedAt) : null,
      rewardDays: entry.rewardDays,
    })),
    rewardDays: REFERRAL_REWARD_DAYS,
  };
}

function statusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Ждёт первой оплаты";
    case "qualified":
      return "Оплатил, бонус ждёт";
    case "rewarded":
      return "Бонус начислен";
    case "rejected":
      return "Не зачтён";
    default:
      return status;
  }
}

export default function Invite({ loaderData }: Route.ComponentProps) {
  const { summary, link, referrals, rewardDays } = loaderData;

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Пригласить коллегу"
          description={
            <>
              Поделитесь ссылкой. Когда коллега зарегистрируется и впервые
              оплатит тариф, вы получите {rewardDays} бонусных дней к своему
              оплаченному периоду. Бонус начисляется только после его оплаты.
            </>
          }
        />

        <DataPanel title="Реферальная ссылка">
          <Stack gap="md">
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Text fw={600}>Ваш код: {summary.code}</Text>
              <Badge variant="light">Стабильная ссылка</Badge>
            </Group>

            <Text
              size="sm"
              style={{ overflowWrap: "anywhere", wordBreak: "break-all" }}
            >
              {link}
            </Text>

            <Group gap="sm" wrap="wrap">
              <CopyButton value={link}>
                {({ copied, copy }) => (
                  <Button variant="light" size="sm" onClick={copy}>
                    {copied ? "Ссылка скопирована" : "Скопировать ссылку"}
                  </Button>
                )}
              </CopyButton>
              <Text size="xs" c="dimmed">
                Самореферал и оплата той же картой не зачитываются; не более
                пяти бонусов за 30 дней.
              </Text>
            </Group>
          </Stack>
        </DataPanel>

        <DataPanel title="Приглашённые">
          <Stack gap="md">
            {referrals.length === 0 ? (
              <EmptyState
                title="Пока никого"
                description="Ссылка работает без ограничения по времени."
              />
            ) : (
              <Table.ScrollContainer minWidth={420}>
                <Table highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Дата</Table.Th>
                      <Table.Th>Статус</Table.Th>
                      <Table.Th>Бонус</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {referrals.map((entry) => (
                      <Table.Tr key={entry.id}>
                        <Table.Td>
                          <Text size="sm">{entry.createdAt}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{statusLabel(entry.status)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">
                            {entry.status === "rewarded" && entry.rewardDays
                              ? entry.rewardDays + " дней"
                              : "—"}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}

            <Divider />

            <Group gap="lg" wrap="wrap">
              <Text size="sm">Приглашено: {summary.invited}</Text>
              <Text size="sm">Ждут оплаты: {summary.pending}</Text>
              <Text size="sm">Начислено дней: {summary.rewardDays}</Text>
            </Group>
          </Stack>
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
