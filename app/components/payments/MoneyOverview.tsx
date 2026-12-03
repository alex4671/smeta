import {
  Badge,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";

type MoneyGroupView = {
  id: string;
  name: string;
  estimateCount: number;
  receivedLabel: string;
  expectedLabel: string;
  overdueLabel: string;
  debtLabel: string;
};

export type MoneyOverviewView = {
  receivedLabel: string;
  expectedLabel: string;
  overdueLabel: string;
  debtLabel: string;
  groups: MoneyGroupView[];
};

function Value({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} style={{ overflowWrap: "anywhere" }}>
        <span data-testid={testId}>{value}</span>
      </Text>
    </Stack>
  );
}

/**
 * The dashboard money widget: the same four numbers across every object.
 * Received counts every settled payment; expected, overdue and debt only
 * count estimates that are still open to the customer.
 */
export function MoneyOverview({ money }: { money: MoneyOverviewView }) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="money-overview">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Деньги по объектам
          </Title>
          <Text size="sm" c="dimmed">
            Получено, ожидается, просрочено и остаток долга по всем объектам.
          </Text>
        </Stack>

        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
          <Paper withBorder p="sm" radius="md">
            <Value
              label="Получено"
              value={money.receivedLabel}
              testId="money-received"
            />
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Value
              label="Ожидается"
              value={money.expectedLabel}
              testId="money-expected"
            />
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Value
              label="Просрочено"
              value={money.overdueLabel}
              testId="money-overdue"
            />
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Value
              label="Остаток долга"
              value={money.debtLabel}
              testId="money-debt"
            />
          </Paper>
        </SimpleGrid>

        {money.groups.length === 0 ? (
          <Text size="sm" c="dimmed">
            Пока нет смет с объектами. Добавьте смету — и деньги появятся здесь.
          </Text>
        ) : (
          <Stack gap="sm">
            {money.groups.map((group) => (
              <Paper
                key={group.id}
                withBorder
                p="sm"
                radius="md"
                data-testid="money-object"
              >
                <Stack gap="xs">
                  <Group justify="space-between" gap="sm" wrap="wrap">
                    <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                      {group.name}
                    </Text>
                    <Badge variant="light">Смет: {group.estimateCount}</Badge>
                  </Group>
                  <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
                    <Value
                      label="Получено"
                      value={group.receivedLabel}
                      testId="money-object-received"
                    />
                    <Value
                      label="Ожидается"
                      value={group.expectedLabel}
                      testId="money-object-expected"
                    />
                    <Value
                      label="Просрочено"
                      value={group.overdueLabel}
                      testId="money-object-overdue"
                    />
                    <Value
                      label="Долг"
                      value={group.debtLabel}
                      testId="money-object-debt"
                    />
                  </SimpleGrid>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
