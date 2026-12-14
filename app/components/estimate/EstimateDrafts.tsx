import { createContext, useContext, useState, type ReactNode } from "react";

import type { ItemNumberDraft } from "../../lib/estimates/editor-types";
import {
  computeEstimateMoney,
  materialQuantityMilli,
  type AdjustmentKind,
  type EstimateAdjustment,
  type EstimateMoney,
} from "../../lib/estimates/totals";
import {
  lineAppliesToVariant,
  type BudgetVariant,
} from "../../lib/estimates/variants";

/**
 * The line fields the optimistic totals read. The row view has more; this is
 * deliberately the smallest shape both the loader data and the row satisfy.
 */
export type DraftLine = {
  id: string;
  kind: string;
  variantGroup: BudgetVariant | null;
  parentItemId: string | null;
  quantityMilli: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  clientVisible: boolean;
  normQuantityMilli: number;
  wasteBasisPoints: number;
};

export type DraftEstimate = {
  activeVariant: BudgetVariant;
  adjustment: EstimateAdjustment;
  sections: readonly { items: readonly DraftLine[] }[];
};

/** The two writes a field makes: one line, or the document adjustment. */
type DraftActions = {
  reportNumbers: (itemId: string, draft: ItemNumberDraft) => void;
  reportAdjustment: (kind: AdjustmentKind, basisPoints: number) => void;
};

export type DraftView = {
  /** The adjustment as it is being typed, before the autosave lands. */
  adjustment: EstimateAdjustment;
  totals: EstimateMoney;
  /** Material quantities that follow the work quantity being typed. */
  quantities: ReadonlyMap<string, number>;
  drafts: Readonly<Record<string, ItemNumberDraft>>;
};

const ActionsContext = createContext<DraftActions | null>(null);
const ViewContext = createContext<DraftView | null>(null);

function deriveQuantities(
  estimate: DraftEstimate,
  drafts: Readonly<Record<string, ItemNumberDraft>>,
): Map<string, number> {
  const allItems = new Map<string, DraftLine>();

  for (const section of estimate.sections) {
    for (const item of section.items) allItems.set(item.id, item);
  }

  // The same derivation the server performs: a material follows its work's
  // current quantity, its norm and its waste. Drafts make the change visible
  // before the autosave lands; the server recomputes on write and on read.
  const quantities = new Map<string, number>();

  for (const section of estimate.sections) {
    for (const item of section.items) {
      if (item.kind === "material" && item.parentItemId) continue;

      quantities.set(
        item.id,
        drafts[item.id]?.quantityMilli ?? item.quantityMilli,
      );
    }
  }

  for (const section of estimate.sections) {
    for (const item of section.items) {
      if (item.kind !== "material" || !item.parentItemId) continue;

      const parent = allItems.get(item.parentItemId);
      const base = parent
        ? (quantities.get(parent.id) ?? parent.quantityMilli)
        : item.quantityMilli;
      const draft = drafts[item.id];
      const norm = draft?.normQuantityMilli ?? item.normQuantityMilli;
      const waste = draft?.wasteBasisPoints ?? item.wasteBasisPoints;

      try {
        quantities.set(item.id, materialQuantityMilli(base, norm, waste));
      } catch {
        quantities.set(item.id, item.quantityMilli);
      }
    }
  }

  return quantities;
}

function sectionInputs(
  estimate: DraftEstimate,
  drafts: Readonly<Record<string, ItemNumberDraft>>,
  quantities: ReadonlyMap<string, number>,
  useDrafts: boolean,
) {
  return estimate.sections.map((section) => ({
    items: section.items.map((item) => {
      const draft = useDrafts ? drafts[item.id] : undefined;
      // A line from another offer stays in the editor so it can be edited, but
      // contributes nothing to this variant's optimistic total. The server
      // applies the same rule in one read; keeping the order means the line
      // labels stay aligned with the rows.
      const included = lineAppliesToVariant(
        { kind: item.kind, variantGroup: item.variantGroup },
        estimate.activeVariant,
      );

      return {
        quantityMilli: included
          ? useDrafts
            ? (quantities.get(item.id) ?? item.quantityMilli)
            : item.quantityMilli
          : 0,
        unitPriceMinor: included
          ? (draft?.unitPriceMinor ?? item.unitPriceMinor)
          : 0,
        costPriceMinor: included
          ? (draft?.costPriceMinor ?? item.costPriceMinor)
          : 0,
        clientVisible: included
          ? (draft?.clientVisible ?? item.clientVisible)
          : false,
      };
    }),
  }));
}

function computeDraftTotals(
  estimate: DraftEstimate,
  drafts: Readonly<Record<string, ItemNumberDraft>>,
  quantities: ReadonlyMap<string, number>,
  adjustment: EstimateAdjustment,
): EstimateMoney {
  try {
    return computeEstimateMoney(
      sectionInputs(estimate, drafts, quantities, true),
      adjustment,
    );
  } catch {
    // A draft that overflows the safe range falls back to the server's last
    // accepted numbers instead of taking the whole page down.
    return computeEstimateMoney(
      sectionInputs(estimate, drafts, quantities, false),
      estimate.adjustment,
    );
  }
}

/**
 * Owns the values the editor shows before the server confirms them.
 *
 * The provider sits between the page and the fields. A keystroke writes one
 * line here and the page element keeps its identity, so React does not render
 * the sections again: only the small labels that read this state (the line,
 * section and document totals) re-render. That is why the fields stay fast
 * without memoising every row.
 */
export function EstimateDraftsProvider({
  estimate,
  children,
}: {
  estimate: DraftEstimate;
  children: ReactNode;
}) {
  const [drafts, setDrafts] = useState<Record<string, ItemNumberDraft>>({});
  const [adjustmentDraft, setAdjustmentDraft] =
    useState<EstimateAdjustment | null>(null);
  // The object is created once, so a row that only reports values never
  // re-renders when another row is typed into.
  const [actions] = useState<DraftActions>(() => ({
    reportNumbers: (itemId, draft) => {
      setDrafts((current) => ({ ...current, [itemId]: draft }));
    },
    reportAdjustment: (kind, basisPoints) => {
      setAdjustmentDraft({ kind, basisPoints });
    },
  }));

  const adjustment = adjustmentDraft ?? estimate.adjustment;
  const quantities = deriveQuantities(estimate, drafts);
  const view: DraftView = {
    adjustment,
    totals: computeDraftTotals(estimate, drafts, quantities, adjustment),
    quantities,
    drafts,
  };

  return (
    <ActionsContext.Provider value={actions}>
      <ViewContext.Provider value={view}>{children}</ViewContext.Provider>
    </ActionsContext.Provider>
  );
}

/** The stable writers; safe to read from a row without subscribing to totals. */
export function useDraftActions(): DraftActions {
  const actions = useContext(ActionsContext);

  if (!actions) {
    throw new Error("useDraftActions must be used inside EstimateDrafts.");
  }

  return actions;
}

/** The optimistic document state. Every caller re-renders on a keystroke. */
export function useDraftView(): DraftView {
  const view = useContext(ViewContext);

  if (!view) {
    throw new Error("useDraftView must be used inside EstimateDrafts.");
  }

  return view;
}
