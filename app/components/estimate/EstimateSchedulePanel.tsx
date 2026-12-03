import {
  Badge,
  Button,
  Checkbox,
  Divider,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { useEffect, useRef } from "react";
import { Form, useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { Notification } from "../Notification";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

export type ScheduleTaskItem = {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  description: string;
  startDateInput: string;
  startLabel: string;
  dueDateInput: string;
  dueLabel: string;
  status: string;
  phase: string;
  phaseLabel: string;
  clientVisible: boolean;
  reminderDaysBefore: number | null;
  reminderLabel: string | null;
  sectionId: string | null;
  sectionTitle: string;
  sectionMissing: boolean;
  dependencyIds: string[];
  dependencyTitles: string[];
  completedAtLabel: string | null;
  completedActId: string | null;
  completedActLabel: string | null;
};

export type ScheduleSummaryView = {
  total: number;
  done: number;
  overdue: number;
  blocked: number;
  nextDueLabel: string | null;
};

type SectionOption = { id: string; title: string };
type ActOption = { id: string; number: string };

const KIND_OPTIONS = [
  { value: "stage", label: "Этап" },
  { value: "task", label: "Задача" },
];

const STATUS_OPTIONS = [
  { value: "planned", label: "Запланирован" },
  { value: "in_progress", label: "В работе" },
  { value: "done", label: "Выполнен" },
  { value: "canceled", label: "Отменён" },
];

const REMINDER_OPTIONS = [
  { value: "", label: "Без напоминания" },
  { value: "0", label: "В день срока" },
  { value: "1", label: "За день" },
  { value: "3", label: "За 3 дня" },
  { value: "7", label: "За 7 дней" },
];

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

function Stat({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap={2}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text fw={700} size="lg" style={{ overflowWrap: "anywhere" }}>
          <span data-testid={testId}>{value}</span>
        </Text>
      </Stack>
    </Paper>
  );
}

function TaskFields({
  task,
  sections,
  tasks,
  today,
  mode,
}: {
  task?: ScheduleTaskItem;
  sections: SectionOption[];
  tasks: ScheduleTaskItem[];
  today: string;
  mode: "create" | "edit";
}) {
  const candidates = tasks.filter((entry) => entry.id !== task?.id);

  return (
    <Stack gap="sm">
      {task ? <input type="hidden" name="taskId" value={task.id} /> : null}

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <TextInput
          label="Название этапа"
          name="title"
          defaultValue={task?.title ?? ""}
          placeholder="Например, штукатурка стен"
          required
          styles={TOUCH_INPUT}
        />
        <NativeSelect
          label="Вид"
          name="kind"
          defaultValue={task?.kind ?? "stage"}
          data={KIND_OPTIONS}
          styles={TOUCH_INPUT}
        />
        <TextInput
          label="Начало"
          name="startDate"
          type="date"
          defaultValue={task?.startDateInput ?? today}
          required
          styles={TOUCH_INPUT}
        />
        <TextInput
          label="Срок"
          name="dueDate"
          type="date"
          defaultValue={task?.dueDateInput ?? today}
          required
          styles={TOUCH_INPUT}
        />
        <NativeSelect
          label="Раздел сметы"
          name="sectionId"
          defaultValue={task?.sectionId ?? ""}
          data={[
            { value: "", label: "Без привязки" },
            ...sections.map((section) => ({
              value: section.id,
              label: section.title,
            })),
          ]}
          styles={TOUCH_INPUT}
        />
        <NativeSelect
          label="Напоминание"
          name="reminderDaysBefore"
          defaultValue={
            task?.reminderDaysBefore === null ||
            task?.reminderDaysBefore === undefined
              ? ""
              : String(task.reminderDaysBefore)
          }
          data={REMINDER_OPTIONS}
          description="Одно напоминание на срок, по каналам из настроек."
          styles={TOUCH_INPUT}
        />
        {mode === "edit" ? (
          <NativeSelect
            label="Статус"
            name="status"
            defaultValue={task?.status ?? "planned"}
            data={STATUS_OPTIONS}
            styles={TOUCH_INPUT}
          />
        ) : null}
      </SimpleGrid>

      <Textarea
        label="Внутренняя заметка"
        name="description"
        defaultValue={task?.description ?? ""}
        description="Видна только бригаде и никогда не попадает на страницу заказчика."
        autosize
        minRows={1}
        maxRows={3}
        styles={TOUCH_INPUT}
      />

      <Checkbox
        name="clientVisible"
        value="1"
        defaultChecked={task ? task.clientVisible : true}
        label="Показывать заказчику"
        description="Заказчик увидит название, сроки и статус, но не заметку."
      />

      <Stack gap={4}>
        <Text size="sm" fw={500}>
          Предыдущие этапы
        </Text>
        <Text size="xs" c="dimmed">
          Пока предыдущий этап не выполнен, этот показывается как ожидающий.
        </Text>
        {candidates.length === 0 ? (
          <Text size="xs" c="dimmed">
            Других этапов ещё нет.
          </Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            {candidates.map((entry) => (
              <Checkbox
                key={entry.id}
                name="dependsOn"
                value={entry.id}
                defaultChecked={task?.dependencyIds.includes(entry.id)}
                label={entry.title}
              />
            ))}
          </SimpleGrid>
        )}
      </Stack>
    </Stack>
  );
}

function NewTaskForm({
  action,
  sections,
  tasks,
  today,
}: {
  action: string;
  sections: SectionOption[];
  tasks: ScheduleTaskItem[];
  today: string;
}) {
  const fetcher = useFetcher<EditorActionData>();
  const formRef = useRef<HTMLFormElement>(null);
  const error = fetcher.data?.error;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      formRef.current?.reset();
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Title order={3} size="h6">
          Новый этап
        </Title>
        {error ? (
          <Notification
            type="error"
            title="Этап не добавлен"
            message={error}
            resetKey={fetcher.data}
          />
        ) : null}
        <form
          ref={formRef}
          method="post"
          action={action}
          data-testid="schedule-new-task-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (formRef.current) {
              fetcher.submit(formRef.current, { method: "post" });
            }
          }}
        >
          <input type="hidden" name="intent" value="add-schedule-task" />
          <TaskFields
            sections={sections}
            tasks={tasks}
            today={today}
            mode="create"
          />
          <Group mt="sm">
            <Button
              type="submit"
              loading={fetcher.state !== "idle"}
              style={{ minHeight: 44 }}
            >
              Добавить этап работ
            </Button>
          </Group>
        </form>
      </Stack>
    </Paper>
  );
}

export function EstimateSchedulePanel({
  action,
  tasks,
  summary,
  sections,
  acts,
  today,
}: {
  action: string;
  tasks: ScheduleTaskItem[];
  summary: ScheduleSummaryView;
  sections: SectionOption[];
  acts: ActOption[];
  today: string;
}) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="schedule-panel">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            График работ
          </Title>
          <Text size="sm" c="dimmed">
            Этапы и задачи с датами и зависимостями. Отметка «выполнен» связана
            с актом, но процент готовности заказчик видит из актов, а не из
            графика.
          </Text>
        </Stack>

        <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
          <Stat
            label="Всего этапов"
            value={String(summary.total)}
            testId="schedule-total"
          />
          <Stat
            label="Выполнено"
            value={String(summary.done)}
            testId="schedule-done"
          />
          <Stat
            label="Просрочено"
            value={String(summary.overdue)}
            testId="schedule-overdue"
          />
          <Stat
            label="Ждут предыдущий"
            value={String(summary.blocked)}
            testId="schedule-blocked"
          />
        </SimpleGrid>

        <Text size="xs" c="dimmed">
          {summary.nextDueLabel
            ? "Ближайший срок: " + summary.nextDueLabel + "."
            : "Открытых этапов со сроком в будущем нет."}
        </Text>

        <Divider />

        {tasks.length === 0 ? (
          <Text size="sm" c="dimmed">
            Графика пока нет. Добавьте первый этап: дату начала, срок и, при
            необходимости, предыдущий этап.
          </Text>
        ) : (
          tasks.map((task) => (
            <Paper
              key={task.id}
              withBorder
              p="sm"
              radius="md"
              data-testid="schedule-task-row"
            >
              <Stack gap="sm">
                <Group justify="space-between" gap="sm" wrap="wrap">
                  <Group gap="xs" wrap="wrap">
                    <Text fw={700} style={{ overflowWrap: "anywhere" }}>
                      <span data-testid="schedule-task-title">
                        {task.title}
                      </span>
                    </Text>
                    <Badge variant="light">{task.kindLabel}</Badge>
                    <Badge
                      color={phaseColor(task.phase)}
                      variant="light"
                      data-testid="schedule-task-phase"
                    >
                      {task.phaseLabel}
                    </Badge>
                    {task.clientVisible ? null : (
                      <Badge color="gray" variant="outline">
                        Только для бригады
                      </Badge>
                    )}
                  </Group>
                  <Text size="sm" c="dimmed">
                    {task.startLabel} — {task.dueLabel}
                  </Text>
                </Group>

                <Text size="xs" c="dimmed">
                  {task.sectionTitle
                    ? "Раздел: " +
                      task.sectionTitle +
                      (task.sectionMissing ? " (удалён)" : "")
                    : "Без привязки к разделу"}
                  {task.reminderLabel
                    ? " · Напоминание " + task.reminderLabel
                    : " · Без напоминания"}
                </Text>

                {task.dependencyTitles.length > 0 ? (
                  <Text size="xs" c="dimmed">
                    После: {task.dependencyTitles.join(", ")}
                  </Text>
                ) : null}

                {task.description ? (
                  <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                    {task.description}
                  </Text>
                ) : null}

                {task.completedActId ? (
                  <Text size="xs" c="dimmed">
                    Закрыт актом {task.completedActLabel ?? task.completedActId}
                    {task.completedAtLabel ? " · " + task.completedAtLabel : ""}
                  </Text>
                ) : null}

                <Group gap="sm" wrap="wrap">
                  {task.status === "done" ? (
                    <Form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="reopen-schedule-task"
                      />
                      <input type="hidden" name="taskId" value={task.id} />
                      <Button
                        type="submit"
                        variant="default"
                        style={{ minHeight: 44 }}
                      >
                        Вернуть в работу
                      </Button>
                    </Form>
                  ) : (
                    <Form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="complete-schedule-task"
                      />
                      <input type="hidden" name="taskId" value={task.id} />
                      <Group gap="sm" align="flex-end" wrap="wrap">
                        <NativeSelect
                          label="Акт"
                          name="actId"
                          data={[
                            { value: "", label: "Без акта" },
                            ...acts.map((act) => ({
                              value: act.id,
                              label: act.number,
                            })),
                          ]}
                          styles={TOUCH_INPUT}
                        />
                        <Button
                          type="submit"
                          color="green"
                          variant="light"
                          style={{ minHeight: 44 }}
                        >
                          Отметить выполненным
                        </Button>
                      </Group>
                    </Form>
                  )}

                  <Form method="post" action={action}>
                    <input
                      type="hidden"
                      name="intent"
                      value="delete-schedule-task"
                    />
                    <input type="hidden" name="taskId" value={task.id} />
                    <Button
                      type="submit"
                      color="red"
                      variant="subtle"
                      style={{ minHeight: 44 }}
                    >
                      Удалить этап
                    </Button>
                  </Form>
                </Group>

                <details>
                  <summary style={{ cursor: "pointer", minHeight: 32 }}>
                    <Text component="span" size="sm" fw={500}>
                      Изменить этап
                    </Text>
                  </summary>
                  <Form method="post" action={action}>
                    <input
                      type="hidden"
                      name="intent"
                      value="save-schedule-task"
                    />
                    <TaskFields
                      task={task}
                      sections={sections}
                      tasks={tasks}
                      today={today}
                      mode="edit"
                    />
                    <Group mt="sm">
                      <Button
                        type="submit"
                        variant="default"
                        style={{ minHeight: 44 }}
                      >
                        Сохранить этап
                      </Button>
                    </Group>
                  </Form>
                </details>
              </Stack>
            </Paper>
          ))
        )}

        <NewTaskForm
          action={action}
          sections={sections}
          tasks={tasks}
          today={today}
        />
      </Stack>
    </Paper>
  );
}
