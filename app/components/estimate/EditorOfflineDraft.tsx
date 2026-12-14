import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRevalidator } from "react-router";

import {
  resolveDraft,
  serverValuesForBlock,
  type DraftBlock,
  type DraftFieldValues,
  type DraftKind,
  type DraftRecord,
  type ServerDraftSnapshot,
} from "../../lib/offline/draft";
import {
  deleteDraft,
  emptyDraft,
  readDraft,
  writeDraft,
} from "../../lib/offline/store";

/**
 * The form fields the offline copy compares. They are the same names the
 * server parsers read, so a draft round-trips through a real form submission
 * without a second translation layer.
 */
const TRACKED_FIELDS: Record<DraftKind, readonly string[]> = {
  meta: [
    "title",
    "number",
    "documentDate",
    "validUntil",
    "clientName",
    "clientPhone",
    "objectName",
    "address",
    "note",
  ],
  item: ["name", "unit", "quantity", "unitPrice"],
  adjustment: ["adjustmentKind", "adjustmentPercent"],
};

const UNDO_LIMIT = 20;

type UndoEntry = {
  form: HTMLFormElement;
  key: string;
  values: DraftFieldValues;
  label: string;
};

type EditSession = {
  form: HTMLFormElement;
  key: string;
  field: string;
  /** Values before the first keystroke in this focus session. */
  values: DraftFieldValues;
  pushed: boolean;
};

export type DraftConflict = {
  block: DraftBlock;
  values: DraftFieldValues;
  serverValues: DraftFieldValues;
};

type SyncOutcome = "saved" | "conflict" | "failed";

type UndoRestore = {
  key: string;
  values: DraftFieldValues;
  revision: number;
};

type EditorOfflineDraftValue = {
  online: boolean;
  syncing: boolean;
  conflicts: DraftConflict[];
  hasDraft: boolean;
  undoAvailable: boolean;
  undo: () => void;
  applyConflicts: () => void;
  discardConflicts: () => void;
};

const EditorOfflineDraftContext = createContext<EditorOfflineDraftValue | null>(
  null,
);

/**
 * A separate context so a row can follow undo without subscribing to the
 * draft banner's state changes on the first keystroke.
 */
const UndoRestoreContext = createContext<UndoRestore | null>(null);

export function useEditorOfflineDraft(): EditorOfflineDraftValue {
  const value = useContext(EditorOfflineDraftContext);

  if (!value) {
    throw new Error("useEditorOfflineDraft must be used inside its provider.");
  }

  return value;
}

export function useUndoRestore(): UndoRestore | null {
  return useContext(UndoRestoreContext);
}

function kindForKey(key: string): DraftKind {
  if (key === "meta") return "meta";
  if (key === "adjustment") return "adjustment";
  return "item";
}

function findForm(key: string): HTMLFormElement | null {
  const forms = document.querySelectorAll<HTMLFormElement>(
    "form[data-draft-key]",
  );

  for (const form of forms) {
    if (form.dataset.draftKey === key) return form;
  }

  return null;
}

function findInput(
  form: HTMLFormElement,
  name: string,
): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null {
  const element = form.elements.namedItem(name);

  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return element;
  }

  return null;
}

function readFields(form: HTMLFormElement, kind: DraftKind): DraftFieldValues {
  const values: DraftFieldValues = {};

  for (const name of TRACKED_FIELDS[kind]) {
    const input = findInput(form, name);
    if (input) values[name] = input.value;
  }

  return values;
}

function hiddenValue(form: HTMLFormElement, name: string): string | undefined {
  const input = findInput(form, name);

  return input?.value || undefined;
}

function fieldLabel(kind: DraftKind, field: string): string {
  const labels: Record<string, string> = {
    title: "название сметы",
    name: "название позиции",
    quantity: "количество",
    unitPrice: "цену",
    unit: "единицу",
    note: "примечание",
    clientName: "заказчика",
    clientPhone: "телефон",
    objectName: "объект",
    address: "адрес",
    number: "номер",
    documentDate: "дату",
    validUntil: "срок действия",
    adjustmentKind: "скидку",
    adjustmentPercent: "процент",
  };

  if (kind === "item" && field === "name") return labels.name!;
  if (kind === "meta" && field === "title") return labels.title!;

  return labels[field] ?? "изменение";
}

/**
 * Write a field the way a user would. React installs its own value tracker on
 * every input, and assigning `.value` directly updates that tracker too, so
 * the next `input` event looks like "no change" and the autosave never runs.
 * Calling the prototype setter first resets the tracker, which is the same
 * technique React's own test utilities use.
 */
function setInputValue(
  input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  if (typeof window === "undefined") {
    input.value = value;

    return;
  }

  const setter =
    input instanceof HTMLTextAreaElement
      ? Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )?.set
      : input instanceof HTMLSelectElement
        ? Object.getOwnPropertyDescriptor(
            window.HTMLSelectElement.prototype,
            "value",
          )?.set
        : Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          )?.set;

  if (setter) setter.call(input, value);
  else input.value = value;
}

function setFormValues(
  form: HTMLFormElement,
  values: DraftFieldValues,
  dispatchInput: boolean,
): void {
  for (const [name, value] of Object.entries(values)) {
    const input = findInput(form, name);

    if (!input || input.value === value) continue;

    setInputValue(input, value);

    if (dispatchInput) {
      // React listens to "change" on a native select and to "input" on text
      // fields; dispatching the wrong one leaves the tracker and autosave cold.
      input.dispatchEvent(
        new Event(input instanceof HTMLSelectElement ? "change" : "input", {
          bubbles: true,
        }),
      );
    }
  }
}

function blockForForm(
  form: HTMLFormElement,
  existing: DraftBlock | undefined,
  snapshot: ServerDraftSnapshot,
): DraftBlock {
  const key = form.dataset.draftKey ?? "meta";
  const kind = kindForKey(key);
  const values = readFields(form, kind);
  const identity = {
    key,
    kind,
    intent: hiddenValue(form, "intent") ?? "",
    itemId: hiddenValue(form, "itemId"),
    sectionId: hiddenValue(form, "sectionId"),
  };
  const base =
    existing?.base ?? serverValuesForBlock(identity, snapshot) ?? values;

  return {
    ...identity,
    base,
    values,
    updatedAt: Date.now(),
  };
}

function conflictFromResolution(
  resolution: ReturnType<typeof resolveDraft>,
): DraftConflict[] {
  return resolution.conflicts.map((entry) => ({
    block: entry.block,
    values: entry.values,
    serverValues: entry.serverValues,
  }));
}

/**
 * Owns the editor's offline copy: it records form edits into IndexedDB,
 * restores them on a later visit, resolves conflicts against the server
 * snapshot and exposes the last-action undo stack.
 *
 * Restoring never dispatches an input event: that would wake the normal
 * autosave and send the draft without its conflict guard. Instead the draft is
 * applied to the DOM and sent by `syncBlocks`, which carries the server
 * timestamp it was compared against.
 */
export function EditorOfflineDraftProvider({
  estimateId,
  action,
  snapshot,
  children,
}: {
  estimateId: string;
  action: string;
  snapshot: ServerDraftSnapshot;
  children: ReactNode;
}) {
  const revalidator = useRevalidator();
  const revalidatorRef = useRef(revalidator);
  const snapshotRef = useRef(snapshot);

  useEffect(() => {
    revalidatorRef.current = revalidator;
    snapshotRef.current = snapshot;
  });
  const draftRef = useRef<DraftRecord>(emptyDraft(estimateId));
  const hydratedRef = useRef(false);
  const sessionRef = useRef<EditSession | null>(null);
  const restoringRef = useRef(false);
  const undoingRef = useRef(false);
  const syncingRef = useRef(false);
  const syncAfterRevalidateRef = useRef(false);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [conflicts, setConflicts] = useState<DraftConflict[]>([]);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const undoStackRef = useRef<UndoEntry[]>([]);
  const [undoRestore, setUndoRestore] = useState<UndoRestore | null>(null);
  const hydratedForRef = useRef<string | null>(null);
  const [hasDraft, setHasDraft] = useState(false);

  const persist = useCallback(() => {
    setHasDraft(Object.keys(draftRef.current.blocks).length > 0);
    void writeDraft(draftRef.current);
  }, []);

  const forget = useCallback(
    (keys: readonly string[]) => {
      for (const key of keys) delete draftRef.current.blocks[key];

      if (Object.keys(draftRef.current.blocks).length === 0) {
        draftRef.current = emptyDraft(estimateId);
        setHasDraft(false);
        void deleteDraft(estimateId);
        return;
      }

      draftRef.current.updatedAt = Date.now();
      setHasDraft(true);
      void writeDraft(draftRef.current);
    },
    [estimateId],
  );

  const applyResolution = useCallback(
    (resolution: ReturnType<typeof resolveDraft>) => {
      const applied = resolution.apply.filter((entry) =>
        findForm(entry.block.key),
      );

      for (const entry of applied) {
        const form = findForm(entry.block.key);
        if (!form) continue;

        // Never overwrite a field the user is typing in right now. The block
        // stays in the draft and is retried on the next online event.
        if (form.contains(document.activeElement)) continue;

        restoringRef.current = true;
        setFormValues(form, entry.values, false);
        restoringRef.current = false;
      }

      if (resolution.discard.length > 0) {
        forget(resolution.discard.map((block) => block.key));
      }

      setConflicts(conflictFromResolution(resolution));

      return applied.filter((entry) => {
        const form = findForm(entry.block.key);
        return Boolean(form && !form.contains(document.activeElement));
      });
    },
    [forget],
  );

  /** Send the given blocks with the base they were compared against. */
  const syncBlocks = useCallback(
    async (blocks: DraftBlock[], { force }: { force: boolean }) => {
      if (syncingRef.current || !navigator.onLine) return;

      const forms = blocks
        .map((block) => ({ block, form: findForm(block.key) }))
        .filter(
          (entry): entry is { block: DraftBlock; form: HTMLFormElement } =>
            entry.form !== null,
        );

      if (forms.length === 0) {
        // The row has no form on this page (an older cached shell, or a line
        // deleted elsewhere). Keep the draft rather than deleting the only
        // copy of the edit; the conflict banner can still surface it.
        return;
      }

      syncingRef.current = true;
      setSyncing(true);

      const results = await Promise.all(
        forms.map(
          async ({
            block,
            form,
          }): Promise<{ block: DraftBlock; outcome: SyncOutcome }> => {
            const body = new FormData(form);

            if (!force) {
              body.set("draftGuard", "1");
              body.set("baseUpdatedAt", snapshotRef.current.updatedAt);

              if (block.kind === "item" && block.itemId) {
                body.set(
                  "baseItem",
                  JSON.stringify(snapshotRef.current.items[block.itemId] ?? {}),
                );
              }
            }

            try {
              const response = await fetch(action, {
                method: "POST",
                body,
                credentials: "same-origin",
                // A session that expired while offline redirects to the login
                // page. Following it would look like a successful save and the
                // draft would be dropped, so a redirect stays "failed".
                redirect: "manual",
              });

              if (response.status === 409) {
                const payload = (await response
                  .clone()
                  .json()
                  .catch(() => null)) as { locked?: boolean } | null;

                // A locked estimate refuses every content write forever; that
                // is not a draft the user can choose to re-apply.
                return {
                  block,
                  outcome: payload?.locked ? "failed" : "conflict",
                };
              }

              return {
                block,
                outcome: response.ok ? "saved" : "failed",
              };
            } catch {
              return { block, outcome: "failed" };
            }
          },
        ),
      );

      syncingRef.current = false;
      setSyncing(false);

      const saved = results
        .filter((entry) => entry.outcome === "saved")
        .map((entry) => entry.block.key);

      if (saved.length > 0) forget(saved);

      const hadConflict = results.some((entry) => entry.outcome === "conflict");

      if (hadConflict) {
        syncAfterRevalidateRef.current = true;
      }

      revalidatorRef.current.revalidate();
    },
    [action, forget],
  );

  const reconcile = useCallback(
    (next: ServerDraftSnapshot, sync: boolean) => {
      const resolution = resolveDraft(draftRef.current, next);
      const applied = applyResolution(resolution);

      if (sync && applied.length > 0 && navigator.onLine) {
        void syncBlocks(
          applied.map((entry) => entry.block),
          { force: false },
        );
      }
    },
    [applyResolution, syncBlocks],
  );

  // Hydrate once per estimate. A later loader response is handled by the
  // online/conflict paths, never by re-reading the draft on every keystroke.
  useEffect(() => {
    if (hydratedForRef.current === estimateId) return;

    let cancelled = false;

    hydratedForRef.current = estimateId;
    hydratedRef.current = false;

    void (async () => {
      const stored = await readDraft(estimateId);

      if (cancelled) return;

      draftRef.current = stored ?? emptyDraft(estimateId);
      hydratedRef.current = true;
      setHasDraft(Object.keys(draftRef.current.blocks).length > 0);

      const isOnline = typeof navigator === "undefined" || navigator.onLine;
      setOnline(isOnline);
      reconcile(snapshotRef.current, isOnline);
    })();

    return () => {
      cancelled = true;
    };
  }, [estimateId, reconcile]);

  // Record every keystroke in the tracked form and remember what the form
  // looked like before the current focus session, which is the undo target.
  useEffect(() => {
    const formFor = (target: EventTarget | null): HTMLFormElement | null => {
      if (!(target instanceof Element)) return null;

      const form = target.closest<HTMLFormElement>("form[data-draft-key]");

      return form;
    };

    const onFocusIn = (event: FocusEvent) => {
      const form = formFor(event.target);

      if (!(event.target instanceof HTMLElement)) return;

      const field = event.target.getAttribute("name");
      const key = form?.dataset.draftKey;

      if (!form || !key || !field) return;

      if (
        sessionRef.current?.form === form &&
        sessionRef.current.field === field &&
        !sessionRef.current.pushed
      ) {
        return;
      }

      sessionRef.current = {
        form,
        key,
        field,
        values: readFields(form, kindForKey(key)),
        pushed: false,
      };
    };

    const onInput = (event: Event) => {
      if (restoringRef.current) return;

      const form = formFor(event.target);
      const key = form?.dataset.draftKey;

      if (!form || !key) return;

      const kind = kindForKey(key);

      if (!undoingRef.current) {
        const session = sessionRef.current;

        if (session?.form === form && !session.pushed) {
          session.pushed = true;
          const entry: UndoEntry = {
            form,
            key,
            values: session.values,
            label: fieldLabel(kind, session.field),
          };

          const nextStack = [
            ...undoStackRef.current.slice(-(UNDO_LIMIT - 1)),
            entry,
          ];

          undoStackRef.current = nextStack;
          setUndoStack(nextStack);
        }
      }

      const existing = draftRef.current.blocks[key];
      const block = blockForForm(form, existing, snapshotRef.current);

      draftRef.current.blocks[key] = block;
      draftRef.current.updatedAt = block.updatedAt;
      persist();
    };

    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("input", onInput, true);

    return () => {
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("input", onInput, true);
    };
  }, [persist]);

  useEffect(() => {
    const update = () => {
      const isOnline = navigator.onLine;

      setOnline(isOnline);

      if (isOnline && Object.keys(draftRef.current.blocks).length > 0) {
        // Revalidate first, so the conflict rule compares against the current
        // server row rather than the copy that was rendered while offline.
        syncAfterRevalidateRef.current = true;
        revalidatorRef.current.revalidate();
      }
    };

    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);

    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (
      revalidator.state !== "idle" ||
      !syncAfterRevalidateRef.current ||
      !hydratedRef.current
    ) {
      return;
    }

    syncAfterRevalidateRef.current = false;
    reconcile(snapshotRef.current, navigator.onLine);
  }, [revalidator.state, reconcile]);

  const undo = useCallback(() => {
    const entry = undoStackRef.current.at(-1);

    if (!entry) return;

    const nextStack = undoStackRef.current.slice(0, -1);
    undoStackRef.current = nextStack;
    setUndoStack(nextStack);

    if (!entry.form.isConnected) return;

    undoingRef.current = true;
    setFormValues(entry.form, entry.values, true);
    undoingRef.current = false;
    sessionRef.current = null;
    setUndoRestore((current) => ({
      key: entry.key,
      values: entry.values,
      revision: (current?.revision ?? 0) + 1,
    }));
  }, []);

  const applyConflicts = useCallback(() => {
    const entries = conflicts;
    setConflicts([]);

    for (const entry of entries) {
      const form = findForm(entry.block.key);
      if (!form) continue;

      restoringRef.current = true;
      setFormValues(form, entry.values, false);
      restoringRef.current = false;
    }

    void syncBlocks(
      entries.map((entry) => entry.block),
      { force: true },
    );
  }, [conflicts, syncBlocks]);

  const discardConflicts = useCallback(() => {
    if (conflicts.length === 0) return;

    forget(conflicts.map((entry) => entry.block.key));
    setConflicts([]);
    revalidatorRef.current.revalidate();
  }, [conflicts, forget]);

  const value: EditorOfflineDraftValue = {
    online,
    syncing,
    conflicts,
    hasDraft,
    undoAvailable: undoStack.length > 0,
    undo,
    applyConflicts,
    discardConflicts,
  };

  return (
    <EditorOfflineDraftContext.Provider value={value}>
      <UndoRestoreContext.Provider value={undoRestore}>
        {children}
      </UndoRestoreContext.Provider>
    </EditorOfflineDraftContext.Provider>
  );
}
