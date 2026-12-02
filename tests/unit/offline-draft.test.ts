import { describe, expect, it } from "vitest";

import {
  changedFields,
  resolveDraft,
  resolveDraftBlock,
  type DraftBlock,
  type DraftRecord,
  type ServerDraftSnapshot,
} from "../../app/lib/offline/draft";

const SERVER_UPDATED_AT = "2026-12-02T10:00:00.000Z";
const SERVER_MS = Date.parse(SERVER_UPDATED_AT);

function block(overrides: Partial<DraftBlock> = {}): DraftBlock {
  return {
    key: "meta",
    kind: "meta",
    intent: "save-meta",
    base: { title: "Старое", clientName: "Иван" },
    values: { title: "Новое", clientName: "Иван" },
    updatedAt: SERVER_MS + 1_000,
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<ServerDraftSnapshot> = {},
): ServerDraftSnapshot {
  return {
    updatedAt: SERVER_UPDATED_AT,
    meta: { title: "Старое", clientName: "Иван" },
    adjustment: { adjustmentKind: "none", adjustmentPercent: "" },
    items: {},
    ...overrides,
  };
}

describe("changedFields", () => {
  it("returns only the fields whose value differs from the base", () => {
    expect(
      changedFields(
        { title: "Старое", number: "1", note: "" },
        { title: "Новое", number: "1", note: "Условие" },
      ),
    ).toEqual({ title: "Новое", note: "Условие" });
  });
});

describe("resolveDraftBlock", () => {
  it("applies the local change when the server still has the base values", () => {
    expect(
      resolveDraftBlock(block(), snapshot().meta, SERVER_UPDATED_AT),
    ).toEqual({
      kind: "apply",
      values: { title: "Новое" },
    });
  });

  it("discards a block with no local change", () => {
    expect(
      resolveDraftBlock(
        block({ values: { ...block().base } }),
        snapshot().meta,
        SERVER_UPDATED_AT,
      ),
    ).toEqual({ kind: "discard" });
  });

  it("discards a block when only the server changed", () => {
    expect(
      resolveDraftBlock(
        block({ values: { ...block().base } }),
        { title: "Сервер", clientName: "Иван" },
        SERVER_UPDATED_AT,
      ),
    ).toEqual({ kind: "discard" });
  });

  it("merges non-overlapping changes without a conflict", () => {
    expect(
      resolveDraftBlock(
        block(),
        { title: "Старое", clientName: "Пётр" },
        SERVER_UPDATED_AT,
      ),
    ).toEqual({ kind: "apply", values: { title: "Новое" } });
  });

  it("lets the newer local edit win when both sides changed the same field", () => {
    expect(
      resolveDraftBlock(
        block({ updatedAt: SERVER_MS + 5_000 }),
        { title: "Сервер", clientName: "Иван" },
        SERVER_UPDATED_AT,
      ),
    ).toEqual({ kind: "apply", values: { title: "Новое" } });
  });

  it("reports a conflict instead of overwriting a newer server value", () => {
    expect(
      resolveDraftBlock(
        block({ updatedAt: SERVER_MS - 5_000 }),
        { title: "Сервер", clientName: "Иван" },
        SERVER_UPDATED_AT,
      ),
    ).toEqual({
      kind: "conflict",
      values: { title: "Новое" },
      serverValues: { title: "Сервер", clientName: "Иван" },
    });
  });

  it("treats an equal timestamp as a conflict", () => {
    expect(
      resolveDraftBlock(
        block({ updatedAt: SERVER_MS }),
        { title: "Сервер", clientName: "Иван" },
        SERVER_UPDATED_AT,
      ),
    ).toMatchObject({ kind: "conflict" });
  });

  it("keeps a local edit as a conflict when the server row no longer exists", () => {
    expect(resolveDraftBlock(block(), null, SERVER_UPDATED_AT)).toMatchObject({
      kind: "conflict",
      values: { title: "Новое" },
      serverValues: {},
    });
  });
});

describe("resolveDraft", () => {
  const draft: DraftRecord = {
    estimateId: "estimate-1",
    updatedAt: SERVER_MS + 1_000,
    blocks: {
      meta: block({ updatedAt: SERVER_MS - 1_000 }),
      "item:item-1": block({
        key: "item:item-1",
        kind: "item",
        intent: "save-item",
        itemId: "item-1",
        sectionId: "section-1",
        base: { name: "Обои", unit: "м²", quantity: "10", unitPrice: "500" },
        values: {
          name: "Обои",
          unit: "м²",
          quantity: "12,5",
          unitPrice: "500",
        },
      }),
      "item:item-2": block({
        key: "item:item-2",
        kind: "item",
        intent: "save-item",
        itemId: "item-2",
        sectionId: "section-1",
        base: { name: "Клей", unit: "шт.", quantity: "1", unitPrice: "300" },
        values: { name: "Клей", unit: "шт.", quantity: "2", unitPrice: "300" },
      }),
    },
  };

  it("sorts blocks into apply, discard and conflict without losing a local edit", () => {
    const resolved = resolveDraft(
      draft,
      snapshot({
        meta: { title: "Сервер", clientName: "Иван" },
        items: {
          "item-1": {
            name: "Обои",
            unit: "м²",
            quantity: "10",
            unitPrice: "500",
          },
          "item-2": {
            name: "Клей",
            unit: "шт.",
            quantity: "1",
            unitPrice: "300",
          },
        },
      }),
    );

    expect(resolved.apply).toEqual([
      {
        block: draft.blocks["item:item-1"],
        values: { quantity: "12,5" },
      },
      {
        block: draft.blocks["item:item-2"],
        values: { quantity: "2" },
      },
    ]);
    expect(resolved.conflicts).toHaveLength(1);
    expect(resolved.conflicts[0]?.block.key).toBe("meta");
    expect(resolved.discard).toEqual([]);
  });

  it("discards blocks the server already has", () => {
    const resolved = resolveDraft(
      {
        ...draft,
        blocks: {
          "item:item-1": {
            ...draft.blocks["item:item-1"]!,
            values: { ...draft.blocks["item:item-1"]!.base },
          },
        },
      },
      snapshot({
        items: {
          "item-1": {
            name: "Обои",
            unit: "м²",
            quantity: "10",
            unitPrice: "500",
          },
        },
      }),
    );

    expect(resolved.apply).toEqual([]);
    expect(resolved.conflicts).toEqual([]);
    expect(resolved.discard.map((entry) => entry.key)).toEqual(["item:item-1"]);
  });
});
