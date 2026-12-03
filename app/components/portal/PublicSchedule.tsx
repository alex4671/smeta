import {
  Badge,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";

import type { Locale } from "../../lib/i18n/locale";
import { t } from "../../lib/i18n/messages";

export type PublicScheduleTask = {
  id: string;
  title: string;
  kindLabel: string;
  startLabel: string;
  dueLabel: string;
  phase: string;
  phaseLabel: string;
  dependencyTitles: string[];
};

function phaseColor(phase: string): string {
  switch (phase) {
    case "done":
      return "green";
    case "overdue":
      return "red";
    case "blocked":
      return "orange";
    case "in_progress":
      return "blue";
    case "canceled":
      return "gray";
    default:
      return "yellow";
  }
}

/**
 * The customer's schedule card. It is deliberately informative, not a second
 * progress bar: the percentage above comes from acts, and a stage marked done
 * here cannot raise it. Internal notes and hidden stages never reach this
 * component.
 */
export function PublicSchedule({
  tasks,
  locale,
}: {
  tasks: PublicScheduleTask[];
  locale: Locale;
}) {
  if (tasks.length === 0) return null;

  return (
    <Paper withBorder p="md" radius="md" data-testid="public-schedule">
      <Stack gap="sm">
        <Stack gap={2}>
          <Title order={2} size="h5">
            {t(locale, "schedule.title")}
          </Title>
          <Text size="sm" c="dimmed">
            {t(locale, "schedule.hint")}
          </Text>
        </Stack>
        <Divider />
        {tasks.map((task) => (
          <Stack key={task.id} gap={2} data-testid="public-schedule-task">
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Group gap="xs" wrap="wrap">
                <Text size="sm" fw={600} style={{ overflowWrap: "anywhere" }}>
                  {task.title}
                </Text>
                <Badge variant="light">{task.kindLabel}</Badge>
                <Badge color={phaseColor(task.phase)} variant="light">
                  {task.phaseLabel}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                {task.startLabel} — {task.dueLabel}
              </Text>
            </Group>
            {task.dependencyTitles.length > 0 ? (
              <Text size="xs" c="dimmed">
                {t(locale, "schedule.after", {
                  titles: task.dependencyTitles.join(", "),
                })}
              </Text>
            ) : null}
          </Stack>
        ))}
      </Stack>
    </Paper>
  );
}
