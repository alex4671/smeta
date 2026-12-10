/**
 * The offline draft and its conflict rule.
 *
 * A draft block remembers both sides of the edit: `base` is what the server
 * showed when the user started, `values` is what the form holds now. Before a
 * draft is sent, the server snapshot is read again. Only locally changed
 * fields are overlaid, so an edit on another device to a different field is
 * never lost. When both sides changed the same field, the newer timestamp wins;
 * a server value that is newer than the draft is never overwritten silently —
 * the block is reported as a conflict and the user chooses.
 *
 * This module is pure so the rule can be exercised without a browser, an
 * IndexedDB implementation, or React.
 */

export type DraftFieldValues = Record<string, string>;

export type DraftKind = "meta" | "item" | "adjustment";

export type DraftBlock = {
  /** Stable form identity: "meta", "adjustment" or "item:<id>". */
  key: string;
  kind: DraftKind;
  intent: string;
  itemId?: string;
  sectionId?: string;
  /** The server values the local edit started from. */
  base: DraftFieldValues;
  /** What the form holds now. */
  values: DraftFieldValues;
  /** Local edit time in epoch milliseconds. */
  updatedAt: number;
};

export type DraftRecord = {
  estimateId: string;
  blocks: Record<string, DraftBlock>;
  updatedAt: number;
};

/**
 * The fields the editor compares, in form-input shape. Dates are YYYY-MM-DD
 * and numbers are the same strings the inputs show, so a comparison never goes
 * through a locale or a float.
 */
export type ServerDraftSnapshot = {
  updatedAt: string;
  meta: DraftFieldValues;
  adjustment: DraftFieldValues;
  items: Record<string, DraftFieldValues>;
};

export type BlockResolution =
  | { kind: "apply"; values: DraftFieldValues }
  | { kind: "discard" }
  | {
      kind: "conflict";
      values: DraftFieldValues;
      serverValues: DraftFieldValues;
    };

export type AppliedBlock = { block: DraftBlock; values: DraftFieldValues };
export type ConflictedBlock = {
  block: DraftBlock;
  values: DraftFieldValues;
  serverValues: DraftFieldValues;
};

export type DraftResolution = {
  apply: AppliedBlock[];
  discard: DraftBlock[];
  conflicts: ConflictedBlock[];
};

/**
 * Whether the server already holds this field, allowing for the formatting it
 * applies on the way in: surrounding whitespace, a non-breaking space, or a
 * decimal comma instead of a dot. Only numeric-looking strings are compared as
 * numbers; a title or a name stays a byte comparison after trimming.
 */
function sameFieldValue(left: string, right: string): boolean {
  if (left === right) return true;

  const a = left.trim().replace(/\u00a0/g, " ");
  const b = right.trim().replace(/\u00a0/g, " ");

  if (a === b) return true;

  const numeric = /^-?\d+(?:[.,]\d+)?$/;
  const compactA = a.replace(/\s+/g, "");
  const compactB = b.replace(/\s+/g, "");

  if (numeric.test(compactA) && numeric.test(compactB)) {
    return (
      Number(compactA.replace(",", ".")) === Number(compactB.replace(",", "."))
    );
  }

  return false;
}

/** Fields whose value in `values` differs from `base`. */
export function changedFields(
  base: DraftFieldValues,
  values: DraftFieldValues,
): DraftFieldValues {
  const changed: DraftFieldValues = {};
  const names = new Set([...Object.keys(base), ...Object.keys(values)]);

  for (const name of names) {
    if ((base[name] ?? "") !== (values[name] ?? "")) {
      changed[name] = values[name] ?? "";
    }
  }

  return changed;
}

/**
 * The merge rule for one form block. `serverValues` is null when the row the
 * draft belongs to no longer exists (for example a deleted line).
 */
export function resolveDraftBlock(
  block: DraftBlock,
  serverValues: DraftFieldValues | null,
  serverUpdatedAt: string,
): BlockResolution {
  const local = changedFields(block.base, block.values);

  if (Object.keys(local).length === 0) return { kind: "discard" };

  if (serverValues === null) {
    return { kind: "conflict", values: local, serverValues: {} };
  }

  // A normal autosave does not clear the offline copy, so the server may
  // already hold exactly what the draft holds. Those fields are settled: there
  // is nothing to send and nothing to report. Without this, revisiting the
  // estimate later turns every saved edit into a false "draft and server
  // diverged" conflict.
  for (const name of Object.keys(local)) {
    if (sameFieldValue(serverValues[name] ?? "", local[name] ?? "")) {
      delete local[name];
    }
  }

  if (Object.keys(local).length === 0) return { kind: "discard" };

  const remote = changedFields(block.base, serverValues);

  if (Object.keys(remote).length === 0) {
    return { kind: "apply", values: local };
  }

  // Different fields can be merged regardless of time: the server keeps its
  // change and the local draft contributes only the fields it touched.
  const overlaps = Object.keys(local).some((name) => name in remote);

  if (!overlaps) return { kind: "apply", values: local };

  const serverMs = Date.parse(serverUpdatedAt);

  // An unparseable server time cannot prove the local edit is newer, so it is
  // treated like an equal timestamp and surfaced as a conflict.
  if (Number.isFinite(serverMs) && block.updatedAt > serverMs) {
    return { kind: "apply", values: local };
  }

  return { kind: "conflict", values: local, serverValues };
}

export function serverValuesForBlock(
  block: Pick<DraftBlock, "kind" | "itemId">,
  snapshot: ServerDraftSnapshot,
): DraftFieldValues | null {
  switch (block.kind) {
    case "meta":
      return snapshot.meta;
    case "adjustment":
      return snapshot.adjustment;
    case "item":
      return block.itemId ? (snapshot.items[block.itemId] ?? null) : null;
  }
}

/** Split every block of a stored draft into apply, discard and conflict. */
export function resolveDraft(
  draft: DraftRecord,
  snapshot: ServerDraftSnapshot,
): DraftResolution {
  const resolution: DraftResolution = {
    apply: [],
    discard: [],
    conflicts: [],
  };

  for (const block of Object.values(draft.blocks)) {
    const serverValues = serverValuesForBlock(block, snapshot);
    const result = resolveDraftBlock(block, serverValues, snapshot.updatedAt);

    if (result.kind === "apply") {
      resolution.apply.push({ block, values: result.values });
    } else if (result.kind === "discard") {
      resolution.discard.push(block);
    } else {
      resolution.conflicts.push({
        block,
        values: result.values,
        serverValues: result.serverValues,
      });
    }
  }

  return resolution;
}
