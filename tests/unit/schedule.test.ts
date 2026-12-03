import { describe, expect, it } from "vitest";

import {
  createsDependencyCycle,
  parseScheduleTaskInput,
  reminderIsDue,
  reminderObjectId,
  reminderOffsetLabel,
  schedulePhaseLabel,
  scheduleTaskPhase,
  summarizeSchedule,
  utcDayIndex,
  type ScheduleDependencyEdge,
  type ScheduleTaskLike,
} from "../../app/lib/schedule/schedule";

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

function form(values: Record<string, string | string[]>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      for (const entry of value) data.append(name, entry);
    } else {
      data.set(name, value);
    }
  }

  return data;
}

function task(
  id: string,
  overrides: Partial<ScheduleTaskLike> = {},
): ScheduleTaskLike {
  return {
    id,
    status: "planned",
    startDate: day("2026-12-01"),
    dueDate: day("2026-12-10"),
    ...overrides,
  };
}

describe("parsing a schedule task", () => {
  it("reads dates, visibility, a section and several predecessors", () => {
    const parsed = parseScheduleTaskInput(
      form({
        title: "  Штукатурка стен ",
        kind: "task",
        status: "in_progress",
        startDate: "2026-12-01",
        dueDate: "2026-12-05",
        description: "Не забыть маяки",
        clientVisible: "1",
        reminderDaysBefore: "1",
        sectionId: "section-1",
        dependsOn: ["task-1", "task-2", "task-1"],
      }),
    );

    expect(parsed).toEqual({
      ok: true,
      value: {
        kind: "task",
        title: "Штукатурка стен",
        description: "Не забыть маяки",
        startDate: day("2026-12-01"),
        dueDate: day("2026-12-05"),
        status: "in_progress",
        clientVisible: true,
        reminderDaysBefore: 1,
        sectionId: "section-1",
        dependencyIds: ["task-1", "task-2"],
      },
    });
  });

  it("rejects a backwards period, a missing date and an unknown reminder", () => {
    const base = {
      title: "Этап",
      startDate: "2026-12-10",
      dueDate: "2026-12-01",
    };

    expect(parseScheduleTaskInput(form(base))).toMatchObject({
      ok: false,
      error: expect.stringContaining("позже"),
    });
    expect(
      parseScheduleTaskInput(form({ ...base, dueDate: "" })),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("срок"),
    });
    expect(
      parseScheduleTaskInput(
        form({
          ...base,
          startDate: "2026-12-01",
          reminderDaysBefore: "2",
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("напоминание"),
    });
  });
});

describe("dependencies and derived phases", () => {
  const edges: ScheduleDependencyEdge[] = [
    { taskId: "b", dependsOnTaskId: "a" },
    { taskId: "c", dependsOnTaskId: "b" },
  ];

  it("finds direct and transitive cycles", () => {
    expect(createsDependencyCycle(edges, "a", "a")).toBe(true);
    expect(createsDependencyCycle(edges, "a", "c")).toBe(true);
    expect(createsDependencyCycle(edges, "c", "a")).toBe(false);
  });

  it("marks an open predecessor as blocked and a missed date as overdue", () => {
    const tasks = new Map([
      ["a", task("a")],
      [
        "b",
        task("b", { startDate: day("2026-12-11"), dueDate: day("2026-12-20") }),
      ],
      ["c", task("c", { dueDate: day("2026-12-01") })],
    ]);

    expect(
      scheduleTaskPhase(tasks.get("a")!, edges, tasks, day("2026-12-05")),
    ).toBe("planned");
    expect(
      scheduleTaskPhase(tasks.get("b")!, edges, tasks, day("2026-12-15")),
    ).toBe("blocked");
    expect(
      scheduleTaskPhase(tasks.get("b")!, edges, tasks, day("2026-12-25")),
    ).toBe("overdue");
    expect(
      scheduleTaskPhase(tasks.get("c")!, edges, tasks, day("2026-12-05")),
    ).toBe("overdue");
  });

  it("lets a done or canceled predecessor release the next stage", () => {
    const tasks = new Map([
      ["a", task("a", { status: "done" })],
      ["b", task("b")],
    ]);

    expect(
      scheduleTaskPhase(tasks.get("b")!, edges, tasks, day("2026-12-01")),
    ).toBe("planned");

    tasks.set("a", task("a", { status: "canceled" }));

    expect(
      scheduleTaskPhase(tasks.get("b")!, edges, tasks, day("2026-12-01")),
    ).toBe("planned");
  });

  it("summarizes open, overdue, blocked and completed stages", () => {
    const tasks = [
      task("a", { status: "done" }),
      task("b", { dueDate: day("2026-12-01") }),
      task("c", { dueDate: day("2026-12-20") }),
    ];
    const summary = summarizeSchedule(tasks, edges, day("2026-12-05"));

    expect(summary).toMatchObject({
      total: 3,
      done: 1,
      open: 2,
      overdue: 1,
      blocked: 1,
    });
    expect(summary.nextDueDate).toEqual(day("2026-12-20"));
  });
});

describe("reminders", () => {
  it("fires once on its own calendar day, not before or after", () => {
    const reminder = {
      id: "task-1",
      status: "planned",
      dueDate: day("2026-12-10"),
      reminderDaysBefore: 1,
    };

    expect(utcDayIndex(day("2026-12-09"))).toBe(
      utcDayIndex(reminder.dueDate) - 1,
    );
    expect(reminderIsDue(reminder, day("2026-12-08"))).toBe(false);
    expect(reminderIsDue(reminder, day("2026-12-09"))).toBe(true);
    expect(
      reminderIsDue({ ...reminder, status: "done" }, day("2026-12-09")),
    ).toBe(false);
    expect(
      reminderIsDue(
        { ...reminder, reminderDaysBefore: null },
        day("2026-12-09"),
      ),
    ).toBe(false);
  });

  it("keeps one stable idempotency key per task, deadline and offset", () => {
    const reminder = {
      id: "task-1",
      dueDate: day("2026-12-10"),
      reminderDaysBefore: 3,
    };

    expect(reminderObjectId(reminder)).toBe("schedule:task-1:2026-12-10:3");
    expect(reminderObjectId(reminder)).toBe(reminderObjectId(reminder));
    expect(
      reminderObjectId({ ...reminder, dueDate: day("2026-12-11") }),
    ).not.toBe(reminderObjectId(reminder));
  });

  it("labels the chosen offset", () => {
    expect(reminderOffsetLabel(0)).toBe("в день срока");
    expect(reminderOffsetLabel(1)).toBe("за день");
    expect(reminderOffsetLabel(3)).toBe("за 3 дня");
    expect(reminderOffsetLabel(7)).toBe("за 7 дней");
    expect(schedulePhaseLabel("blocked")).toBe("Ждёт предыдущий этап");
  });
});
