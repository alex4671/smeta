import {
  Badge,
  Button,
  Checkbox,
  Divider,
  Group,
  Paper,
  Progress,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { formatQuantityMilli } from "../../lib/utils/quantity";
import { Notification } from "../Notification";
import { PlanFeatureNotice } from "../PlanFeatureNotice";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

export type ActBasisLine = {
  lineId: string;
  name: string;
  unit: string;
  plannedQuantityMilli: number;
  closedQuantityMilli: number;
  remainingQuantityMilli: number;
  percentBasisPoints: number;
};

export type ActListItem = {
  id: string;
  number: string;
  periodLabel: string;
  amountLabel: string;
  percentLabel: string;
  pdfHref: string;
};

type Props = {
  action: string;
  /** False on a plan without acts; progress and issued acts stay readable. */
  allowed: boolean;
  periodStartInput: string;
  periodEndInput: string;
  revisionNumber: number | null;
  progress: {
    percentBasisPoints: number;
    percentLabel: string;
    closedLabel: string;
    totalLabel: string;
    complete: boolean;
    actCount: number;
  };
  lines: ActBasisLine[];
  acts: ActListItem[];
};

/**
 * The owner's acts block. The form posts one fact quantity per estimate line;
 * the server validates the remaining volume and writes an immutable document.
 * A repeated period comes back as a warning, and the same form then asks for
 * the explicit confirmation instead of writing silently.
 */
export function EstimateActsPanel({
  action,
  allowed,
  periodStartInput,
  periodEndInput,
  revisionNumber,
  progress,
  lines,
  acts,
}: Props) {
  const fetcher = useFetcher<EditorActionData>();
  const duplicate = fetcher.data?.actDuplicate;
  const error = fetcher.data?.error;
  const openLines = lines.filter((line) => line.remainingQuantityMilli > 0);
  const hasLines = lines.length > 0;

  return (
    <Paper withBorder p="md" radius="md" data-testid="acts-panel">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Акты выполненных работ
          </Title>
          <Text size="sm" c="dimmed">
            Акт фиксирует фактические объёмы за период по версии сметы
            {revisionNumber ? " №" + revisionNumber : ""} и не меняет саму
            смету. Он закрывает выбранные объёмы: закрыть больше плана нельзя.
          </Text>
        </Stack>

        {allowed ? null : <PlanFeatureNotice feature="act" />}

        {hasLines ? (
          <Paper withBorder p="sm" radius="sm">
            <Stack gap={4}>
              <Group justify="space-between" gap="md" wrap="wrap">
                <Text size="sm" fw={500}>
                  Выполнено по актам
                </Text>
                <Text size="sm" fw={700} data-testid="act-progress">
                  {progress.percentLabel}
                </Text>
              </Group>
              <Progress
                value={progress.percentBasisPoints / 100}
                color={progress.complete ? "green" : "blue"}
                aria-hidden
              />
              <Text size="xs" c="dimmed">
                Закрыто {progress.closedLabel} из {progress.totalLabel}
                {progress.complete ? " · смета закрыта полностью" : ""}.
              </Text>
            </Stack>
          </Paper>
        ) : (
          <Text size="sm" c="dimmed">
            В смете пока нет позиций. Акт закрывает объёмы работ, поэтому
            сначала добавьте работы или материалы в редакторе.
          </Text>
        )}

        {error ? (
          <Notification
            type="error"
            title="Акт не сформирован"
            message={error}
            resetKey={fetcher.data}
          />
        ) : null}

        {!allowed ? null : !hasLines ? null : openLines.length === 0 ? (
          <Text size="sm" c="dimmed">
            Все позиции этой версии закрыты актами. Чтобы выставить новые
            объёмы, сохраните новую версию сметы.
          </Text>
        ) : (
          <fetcher.Form method="post" action={action}>
            <input type="hidden" name="intent" value="issue-act" />
            <Stack gap="sm">
              <Group grow align="flex-start" gap="sm">
                <TextInput
                  label="Начало периода"
                  name="periodStart"
                  type="date"
                  defaultValue={periodStartInput}
                  required
                  styles={TOUCH_INPUT}
                />
                <TextInput
                  label="Конец периода"
                  name="periodEnd"
                  type="date"
                  defaultValue={periodEndInput}
                  required
                  styles={TOUCH_INPUT}
                />
              </Group>

              <Stack gap="xs">
                {openLines.map((line) => (
                  <TextInput
                    key={line.lineId}
                    label={"Факт: " + line.name}
                    name={"line." + line.lineId}
                    placeholder={
                      "0 из " +
                      formatQuantityMilli(line.plannedQuantityMilli) +
                      " " +
                      line.unit
                    }
                    description={
                      "План " +
                      formatQuantityMilli(line.plannedQuantityMilli) +
                      " " +
                      line.unit +
                      " · закрыто " +
                      formatQuantityMilli(line.closedQuantityMilli) +
                      " · осталось " +
                      formatQuantityMilli(line.remainingQuantityMilli)
                    }
                    inputMode="decimal"
                    styles={TOUCH_INPUT}
                  />
                ))}
              </Stack>

              {duplicate ? (
                <Stack gap="xs">
                  <Notification
                    type="warning"
                    title="Такой акт уже есть"
                    message={
                      "Акт " +
                      duplicate.number +
                      " за период " +
                      duplicate.periodLabel +
                      " уже сформирован. Проверьте объёмы: повторная запись создаст второй документ."
                    }
                    resetKey={fetcher.data}
                  />
                  <Checkbox
                    name="confirmDuplicate"
                    value="1"
                    label="Всё равно сформировать акт за этот период"
                    styles={TOUCH_INPUT}
                  />
                </Stack>
              ) : null}

              <Group>
                <Button
                  type="submit"
                  loading={fetcher.state !== "idle"}
                  style={{ minHeight: 44 }}
                >
                  {duplicate ? "Сформировать повторно" : "Сформировать акт"}
                </Button>
              </Group>
            </Stack>
          </fetcher.Form>
        )}

        <Divider />

        <Group justify="space-between" gap="sm" wrap="wrap">
          <Title order={3} size="h6">
            Сформированные акты
          </Title>
          <Text size="xs" c="dimmed">
            Всего: {acts.length}
          </Text>
        </Group>

        {acts.length === 0 ? (
          <Text size="sm" c="dimmed">
            Актов пока нет. Первый акт получит номер вида АКТ-2026-0001.
          </Text>
        ) : (
          acts.map((act) => (
            <Paper
              key={act.id}
              withBorder
              p="sm"
              radius="md"
              data-testid="act-row"
            >
              <Stack gap="sm">
                <Group justify="space-between" gap="sm" wrap="wrap">
                  <Group gap="xs" wrap="wrap">
                    <Text fw={700} data-testid="act-number">
                      {act.number}
                    </Text>
                    <Badge color="blue" variant="light">
                      {act.percentLabel}
                    </Badge>
                  </Group>
                  <Text fw={600}>{act.amountLabel}</Text>
                </Group>
                <Text size="sm" c="dimmed" data-testid="act-period">
                  {act.periodLabel}
                </Text>
                <Group>
                  <Button
                    component="a"
                    href={act.pdfHref}
                    variant="default"
                    style={{ minHeight: 44 }}
                  >
                    Скачать акт
                  </Button>
                </Group>
              </Stack>
            </Paper>
          ))
        )}
      </Stack>
    </Paper>
  );
}
