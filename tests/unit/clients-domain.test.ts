import { describe, expect, it } from "vitest";

import {
  clientDebtMinor,
  duplicateNameGroups,
  hasDuplicateName,
  isOpenEstimateStatus,
  normalizeClientName,
  parseClientInput,
  parseObjectInput,
} from "../../app/lib/clients/clients";

function form(entries: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(entries)) data.set(name, value);

  return data;
}

describe("client debt", () => {
  it("counts only estimates that are out with the customer", () => {
    const rows = [
      { status: "draft", totalMinor: 1_000 },
      { status: "sent", totalMinor: 2_000 },
      { status: "viewed", totalMinor: 3_000 },
      { status: "approved", totalMinor: 4_000 },
      { status: "in_progress", totalMinor: 5_000 },
      { status: "completed", totalMinor: 6_000 },
      { status: "rejected", totalMinor: 7_000 },
      { status: "archived", totalMinor: 8_000 },
      { status: "unknown", totalMinor: 9_000 },
    ];

    expect(clientDebtMinor(rows)).toBe(14_000);
  });

  it("treats every open phase as open and the rest as closed", () => {
    expect(isOpenEstimateStatus("sent")).toBe(true);
    expect(isOpenEstimateStatus("viewed")).toBe(true);
    expect(isOpenEstimateStatus("approved")).toBe(true);
    expect(isOpenEstimateStatus("in_progress")).toBe(true);
    expect(isOpenEstimateStatus("draft")).toBe(false);
    expect(isOpenEstimateStatus("completed")).toBe(false);
    expect(isOpenEstimateStatus("rejected")).toBe(false);
    expect(isOpenEstimateStatus("archived")).toBe(false);
    expect(isOpenEstimateStatus("weird")).toBe(false);
  });

  it("subtracts recorded payments and never shows a negative debt", () => {
    const rows = [{ status: "approved" as const, totalMinor: 10_000 }];

    expect(clientDebtMinor(rows, 3_000)).toBe(7_000);
    expect(clientDebtMinor(rows, 15_000)).toBe(0);
  });

  it("refuses to aggregate past the safe integer range", () => {
    expect(() =>
      clientDebtMinor([
        { status: "approved", totalMinor: Number.MAX_SAFE_INTEGER },
        { status: "sent", totalMinor: 1 },
      ]),
    ).toThrow(/safe integer/);
  });
});

describe("duplicate client names", () => {
  it("folds case and spacing when it groups names", () => {
    expect(normalizeClientName("  Иван   Петров ")).toBe("иван петров");

    const groups = duplicateNameGroups([
      { id: "a", name: "Иван Петров" },
      { id: "b", name: " иван  ПЕТРОВ " },
      { id: "c", name: "Мария" },
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("returns every duplicate group and no singleton", () => {
    const groups = duplicateNameGroups([
      { id: "a", name: "Иван" },
      { id: "b", name: "Мария" },
      { id: "c", name: "Иван" },
      { id: "d", name: "Мария" },
      { id: "e", name: "Пётр" },
    ]);

    expect(groups.map((group) => group.map((row) => row.id))).toEqual([
      ["a", "c"],
      ["b", "d"],
    ]);
  });

  it("warns about a name that already exists unless it is the same row", () => {
    const rows = [
      { id: "a", name: "Иван Петров" },
      { id: "b", name: "Мария" },
    ];

    expect(hasDuplicateName(rows, "иван петров")).toBe(true);
    expect(hasDuplicateName(rows, "иван петров", "a")).toBe(false);
    expect(hasDuplicateName(rows, "Пётр")).toBe(false);
  });
});

describe("client and object input", () => {
  it("trims a client and turns blank optional fields into null or empty", () => {
    expect(
      parseClientInput(
        form({
          name: "  Иван Петров ",
          phone: " +7 900 000-00-00 ",
          note: "  Звонить после 18:00 ",
          nextAction: " Позвонить в пятницу ",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        name: "Иван Петров",
        phone: "+7 900 000-00-00",
        note: "Звонить после 18:00",
        nextAction: "Позвонить в пятницу",
      },
    });

    expect(parseClientInput(form({ name: "Мария" }))).toMatchObject({
      ok: true,
      value: { name: "Мария", phone: null, note: "", nextAction: "" },
    });
  });

  it("rejects an empty or overlong client name", () => {
    expect(parseClientInput(form({ name: "   " }))).toMatchObject({
      ok: false,
      error: "Укажите имя клиента.",
    });
    expect(parseClientInput(form({ name: "x".repeat(201) }))).toMatchObject({
      ok: false,
    });
  });

  it("parses an object with an optional client link", () => {
    expect(
      parseObjectInput(
        form({
          name: " Квартира на Ленина ",
          address: " ул. Ленина, 1 ",
          clientId: "client-a",
          note: " Второй подъезд ",
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        name: "Квартира на Ленина",
        address: "ул. Ленина, 1",
        clientId: "client-a",
        note: "Второй подъезд",
      },
    });

    expect(parseObjectInput(form({ name: "Офис" }))).toMatchObject({
      ok: true,
      value: { name: "Офис", address: null, clientId: null, note: "" },
    });
  });

  it("rejects an empty object name", () => {
    expect(parseObjectInput(form({ name: " " }))).toMatchObject({
      ok: false,
      error: "Укажите название объекта.",
    });
  });
});
