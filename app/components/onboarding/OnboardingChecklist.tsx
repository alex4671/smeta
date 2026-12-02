import {
  Badge,
  Button,
  Group,
  Paper,
  Progress,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { OnboardingStatus } from "../../lib/onboarding/onboarding";

/**
 * The first-run block. A row is a list item so a screen reader hears the
 * progress, and the badge says "Готово" only when the domain has evidence.
 */
export function OnboardingChecklist({ status }: { status: OnboardingStatus }) {
  if (status.complete) return null;

  return (
    <Paper withBorder p={{ base: "md", sm: "lg" }} radius="md">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={2} size="h5">
              Первый запуск
            </Title>
            <Text size="sm" c="dimmed">
              Короткий путь от пустого аккаунта до сметы, которую заказчик
              согласует и оплатит.
            </Text>
          </Stack>
          <Badge variant="light" color="gray" style={{ flexShrink: 0 }}>
            {status.completed} из {status.total}
          </Badge>
        </Group>

        <Progress
          value={(status.completed / status.total) * 100}
          aria-label="Прогресс первого запуска"
          size="sm"
        />

        <Stack
          component="ol"
          gap="xs"
          style={{ listStyle: "none", padding: 0, margin: 0 }}
        >
          {status.steps.map((step) => (
            <Group
              component="li"
              key={step.id}
              justify="space-between"
              align="flex-start"
              gap="sm"
              wrap="wrap"
              style={{
                borderTop: "1px solid var(--mantine-color-default-border)",
                paddingTop: 8,
              }}
            >
              <Stack gap={2} style={{ flex: 1, minWidth: 200 }}>
                <Group gap="xs" wrap="wrap">
                  <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                    {step.title}
                  </Text>
                  <Badge
                    variant="light"
                    color={step.done ? "teal" : "gray"}
                    size="sm"
                  >
                    {step.done ? "Готово" : "Осталось"}
                  </Badge>
                </Group>
                <Text size="sm" c="dimmed">
                  {step.description}
                </Text>
              </Stack>

              {step.done ? null : (
                <Button
                  component={Link}
                  to={step.href}
                  variant="default"
                  size="compact-md"
                  style={{ minHeight: 44 }}
                >
                  {step.action}
                </Button>
              )}
            </Group>
          ))}
        </Stack>
      </Stack>
    </Paper>
  );
}
