import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconAdjustments from "@tabler/icons-react/icons/IconAdjustments";
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconArrowUp from "@tabler/icons-react/icons/IconArrowUp";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type { EditorActionData } from "../../lib/estimates/editor-types";
import { DEFAULT_ITEM_UNIT } from "../../lib/estimates/inputs";
import {
  BUDGET_VARIANTS,
  BUDGET_VARIANT_LABELS,
} from "../../lib/estimates/variants";
import type { EstimateItemKind } from "../../lib/estimates/item-kind";
import { lineTotalMinor } from "../../lib/estimates/totals";
import {
  formatRub,
  formatRublesInput,
  parseRubMinor,
} from "../../lib/utils/money";
import { parsePercentBp } from "../../lib/utils/percent";
import {
  formatQuantityMilli,
  parseQuantityMilli,
} from "../../lib/utils/quantity";
import { Notification } from "../Notification";
import { useUndoRestore } from "./EditorOfflineDraft";
import { useDraftActions, useDraftView } from "./EstimateDrafts";
import { ITEM_NAME_LIST_ID, ITEM_UNIT_LIST_ID } from "./EstimateItemRow";
import type { ItemSuggestion } from "./EstimateItemRow";
import type { PriceItemPickerEntry } from "./PriceItemPicker";
import { InlineField } from "./InlineField";
import { SaveStatus } from "./SaveStatus";
import "./estimate-line.css";

/** The line as the editor body passes it: item data plus formatted labels. */
export type EstimateItemLineView = {
  id: string;
  name: string;
  unit: string;
  kind: EstimateItemKind;
  kindLabel: string;
  attached: boolean;
  clientVisible: boolean;
  variantGroup: "standard" | "comfort" | "premium" | null;
  variantGroupLabel: string;
  quantityInput: string;
  unitPriceInput: string;
  costInput: string;
  normInput: string;
  wasteInput: string;
  quantityMilli: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  normQuantityMilli: number;
  wasteBasisPoints: number;
};

type ItemDraft = {
  name: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  cost: string;
  norm: string;
  waste: string;
};

function draftFromLine(item: EstimateItemLineView): ItemDraft {
  return {
    name: item.name,
    unit: item.unit,
    quantity: item.quantityInput,
    unitPrice: item.unitPriceInput,
    cost: item.costInput,
    norm: item.normInput,
    waste: item.wasteInput,
  };
}

/** A checkbox next to a hidden "0" field: the last value wins. */
function readVisibility(data: FormData, fallback: boolean): boolean {
  const values = data.getAll("clientVisible");

  if (values.length === 0) return fallback;

  return values.at(-1) === "1";
}

type EstimateItemLineProps = {
  estimateId: string;
  sectionId: string;
  sectionIndex: number;
  item: EstimateItemLineView;
  index: number;
  suggestions: readonly ItemSuggestion[];
  priceItems: readonly PriceItemPickerEntry[];
  showCost: boolean;
  showVariant: boolean;
  showMaterials: boolean;
  action: string;
};

/** One line: text that becomes a field on click, extras on a second line. */
export function EstimateItemLine({
  estimateId,
  sectionId,
  sectionIndex,
  item,
  index,
  suggestions,
  priceItems,
  showCost,
  showVariant,
  showMaterials,
  action,
}: EstimateItemLineProps) {
  const fetcher = useFetcher<EditorActionData>();
  const rowAction = useFetcher<EditorActionData>();
  const attachAction = useFetcher<EditorActionData>();
  const {
    dirtyRef: autosaveDirtyRef,
    formRef,
    markDirty,
    saving: autosaveSaving,
    schedule,
    submitNow: autosaveSubmitNow,
  } = useAutosave(fetcher);
  const { reportNumbers } = useDraftActions();
  const undoRestore = useUndoRestore();
  const [draft, setDraft] = useState<ItemDraft>(() => draftFromLine(item));
  const [seenUndoRevision, setSeenUndoRevision] = useState(
    undoRestore?.revision ?? 0,
  );
  const handledUndoRef = useRef(seenUndoRevision);
  const [unitEdited, setUnitEdited] = useState(false);
  const itemKey = "item:" + item.id;
  const error = fetcher.data?.error;
  const isMaterial = item.kind === "material";
  const attached = isMaterial && item.attached;
  const canHide = item.kind !== "work";
  const materialOptions = priceItems.filter(
    (entry) => entry.kind === "material",
  );
  // The toggle earns its place only when something is behind it.
  const hasExtras = showCost || attached || canHide;

  /**
   * Publish the line as it is being typed. The editor's totals read this
   * through a context, so only the labels re-render, not the whole page.
   */
  const publish = useCallback(
    (next: ItemDraft) => {
      const form = formRef.current;
      const quantityMilli = parseQuantityMilli(next.quantity);
      const unitPriceMinor = parseRubMinor(next.unitPrice);
      const costPriceMinor = parseRubMinor(next.cost);
      const normQuantityMilli = parseQuantityMilli(next.norm);
      const wasteBasisPoints = parsePercentBp(next.waste);
      const clientVisible = form
        ? readVisibility(new FormData(form), item.clientVisible)
        : item.clientVisible;

      try {
        if (quantityMilli !== null && unitPriceMinor !== null) {
          lineTotalMinor(quantityMilli, unitPriceMinor);
        }

        reportNumbers(item.id, {
          quantityMilli,
          unitPriceMinor,
          costPriceMinor,
          normQuantityMilli,
          wasteBasisPoints,
          clientVisible,
        });
      } catch {
        reportNumbers(item.id, {
          quantityMilli: null,
          unitPriceMinor: null,
          costPriceMinor: null,
          normQuantityMilli: null,
          wasteBasisPoints: null,
          clientVisible,
        });
      }
    },
    [formRef, item.clientVisible, item.id, reportNumbers],
  );

  // Undo dispatches an input into the hidden form input. The preview reads
  // React state, so adopt the restored values before painting that revision.
  if (undoRestore && undoRestore.revision !== seenUndoRevision) {
    setSeenUndoRevision(undoRestore.revision);

    if (undoRestore.key === itemKey) {
      const restored = undoRestore.values;

      if (restored.unit !== undefined) setUnitEdited(true);
      setDraft((current) => ({
        ...current,
        name: restored.name ?? current.name,
        unit: restored.unit ?? current.unit,
        quantity: restored.quantity ?? current.quantity,
        unitPrice: restored.unitPrice ?? current.unitPrice,
      }));
    }
  }

  const update = (patch: Partial<ItemDraft>) => {
    const next = { ...draft, ...patch };

    setDraft(next);
    markDirty();
    schedule();
    publish(next);
  };

  const commit = () => {
    if (autosaveDirtyRef.current) autosaveSubmitNow();
  };

  // Once the restored values are painted, update the totals and save them
  // through the normal autosave path with the corrected form values.
  useEffect(() => {
    if (!undoRestore || undoRestore.revision === handledUndoRef.current) return;

    handledUndoRef.current = undoRestore.revision;

    if (undoRestore.key !== itemKey) return;

    markDirty();
    schedule();
    publish(draft);
  }, [undoRestore, itemKey, draft, markDirty, schedule, publish]);

  /**
   * A name the owner has already billed fills the unit and the price when they
   * are still empty. The write happens on the next render, so the form carries
   * the filled values, not the old ones.
   */
  const commitName = () => {
    const typed = draft.name.trim().toLowerCase();
    const suggestion = suggestions.find(
      (entry) => entry.name.trim().toLowerCase() === typed,
    );

    if (!suggestion) {
      commit();
      return;
    }

    const unitEmpty =
      draft.unit.trim().length === 0 ||
      (!unitEdited && draft.unit.trim() === DEFAULT_ITEM_UNIT);
    const priceIsPlaceholder =
      draft.unitPrice.trim().length === 0 ||
      parseRubMinor(draft.unitPrice) === 0;

    if (unitEmpty || priceIsPlaceholder) {
      const next = {
        ...draft,
        unit: unitEmpty ? suggestion.unit : draft.unit,
        unitPrice: priceIsPlaceholder
          ? formatRublesInput(suggestion.unitPriceMinor)
          : draft.unitPrice,
      };

      setDraft(next);
      markDirty();
      schedule();
      publish(next);
      return;
    }

    commit();
  };

  const changeVisibility = () => {
    markDirty();
    schedule();
    publish(draft);
  };

  const actionButton = (
    intent: string,
    label: string,
    icon: ReactNode,
    extra: Record<string, string> = {},
    color?: "red",
  ) => (
    <rowAction.Form method="post" action={action}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="estimateId" value={estimateId} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <input type="hidden" name="itemId" value={item.id} />
      {Object.entries(extra).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <ActionIcon
        type="submit"
        variant="subtle"
        color={color}
        size="lg"
        aria-label={label}
        title={label}
      >
        {icon}
      </ActionIcon>
    </rowAction.Form>
  );

  return (
    <Box className="estimate-line">
      <Group
        className="estimate-line-badges"
        gap={6}
        wrap="wrap"
        align="center"
      >
        <Text size="xs" c="dimmed">
          Позиция {index + 1}
        </Text>
        {isMaterial ? (
          <Badge size="xs" variant="light" color="teal">
            {item.kindLabel}
          </Badge>
        ) : null}
        {item.variantGroup ? (
          <Badge
            size="xs"
            variant="light"
            color="blue"
            data-testid="item-variant"
          >
            {item.variantGroupLabel}
          </Badge>
        ) : null}
        <ClientVisibilityBadge item={item} />
      </Group>

      <form
        ref={formRef}
        className="estimate-line-form"
        method="post"
        action={action}
        data-draft-key={"item:" + item.id}
        onSubmit={(event) => {
          event.preventDefault();
          autosaveSubmitNow();
        }}
      >
        <input type="hidden" name="intent" value="save-item" />
        <input type="hidden" name="estimateId" value={estimateId} />
        <input type="hidden" name="sectionId" value={sectionId} />
        <input type="hidden" name="itemId" value={item.id} />

        <div className="estimate-line-fields">
          <Group
            className="estimate-line-name"
            gap={4}
            wrap="nowrap"
            align="center"
          >
            <InlineField
              name="name"
              value={draft.name}
              label="Название"
              placeholder="Название позиции"
              list={ITEM_NAME_LIST_ID}
              inputRole="textbox"
              style={{ flex: 1, minWidth: 0 }}
              onChange={(value) => update({ name: value })}
              onCommit={commitName}
            />

            {hasExtras ? (
              <details className="estimate-line-extras">
                <summary
                  className="estimate-line-extras-toggle"
                  aria-label="Дополнительные поля позиции"
                  title="Себестоимость, вариант бюджета, видимость"
                >
                  <IconAdjustments size={18} stroke={2} />
                </summary>
                <div className="estimate-line-extras-body">
                  <Stack gap="sm">
                    {showCost ? (
                      <Stack gap={2}>
                        <Text size="xs" c="dimmed">
                          Себестоимость, ₽
                        </Text>
                        <InlineField
                          name="cost"
                          value={draft.cost}
                          label="Себестоимость, ₽"
                          numeric
                          onChange={(value) => update({ cost: value })}
                          onCommit={commit}
                        />
                      </Stack>
                    ) : null}

                    {attached ? (
                      <>
                        <Stack gap={2}>
                          <Text size="xs" c="dimmed">
                            Норма на единицу
                          </Text>
                          <InlineField
                            name="norm"
                            value={draft.norm}
                            label="Норма на единицу"
                            numeric
                            onChange={(value) => update({ norm: value })}
                            onCommit={commit}
                          />
                        </Stack>
                        <Stack gap={2}>
                          <Text size="xs" c="dimmed">
                            Отходы, %
                          </Text>
                          <InlineField
                            name="waste"
                            value={draft.waste}
                            label="Отходы, %"
                            numeric
                            onChange={(value) => update({ waste: value })}
                            onCommit={commit}
                          />
                        </Stack>
                      </>
                    ) : null}

                    {canHide && showVariant ? (
                      <NativeSelect
                        size="xs"
                        label="Вариант бюджета"
                        name="variantGroup"
                        data={[
                          { value: "", label: "Общий для всех" },
                          ...BUDGET_VARIANTS.map((variant) => ({
                            value: variant,
                            label: BUDGET_VARIANT_LABELS[variant],
                          })),
                        ]}
                        defaultValue={item.variantGroup ?? ""}
                        onChange={() => {
                          markDirty();
                          schedule();
                        }}
                        onBlur={commit}
                      />
                    ) : null}

                    {canHide ? (
                      <>
                        <input type="hidden" name="clientVisible" value="0" />
                        <Checkbox
                          size="xs"
                          name="clientVisible"
                          value="1"
                          defaultChecked={item.clientVisible}
                          label="Видно клиенту"
                          onChange={changeVisibility}
                        />
                      </>
                    ) : null}

                    <SaveStatus saving={autosaveSaving} error={error} />
                  </Stack>
                </div>
              </details>
            ) : null}
          </Group>

          <div className="estimate-line-cell">
            <Text size="xs" c="dimmed" hiddenFrom="sm" aria-hidden="true">
              Ед.
            </Text>
            <InlineField
              name="unit"
              value={draft.unit}
              label="Единица"
              placeholder="ед."
              list={ITEM_UNIT_LIST_ID}
              onChange={(value) => {
                setUnitEdited(true);
                update({ unit: value });
              }}
              onCommit={commit}
            />
          </div>

          {attached ? (
            <MaterialQuantityField item={item} />
          ) : (
            <div className="estimate-line-cell">
              <Text size="xs" c="dimmed" hiddenFrom="sm" aria-hidden="true">
                Кол-во
              </Text>
              <InlineField
                name="quantity"
                value={draft.quantity}
                label="Количество"
                placeholder="кол-во"
                numeric
                onChange={(value) => update({ quantity: value })}
                onCommit={commit}
              />
            </div>
          )}

          <div className="estimate-line-cell">
            <Text size="xs" c="dimmed" hiddenFrom="sm" aria-hidden="true">
              Цена, ₽
            </Text>
            <InlineField
              name="unitPrice"
              value={draft.unitPrice}
              label="Цена, ₽"
              placeholder="цена"
              numeric
              onChange={(value) => update({ unitPrice: value })}
              onCommit={commit}
            />
          </div>

          <div className="estimate-line-total">
            <Text size="xs" c="dimmed" hiddenFrom="sm">
              Сумма
            </Text>
            <LineTotal sectionIndex={sectionIndex} itemIndex={index} />
          </div>
        </div>

        <Button type="submit" variant="default" className="no-js-only">
          Сохранить позицию
        </Button>
      </form>

      <Group className="estimate-line-actions" gap={2} wrap="nowrap">
        {actionButton(
          "move-item",
          "Переместить позицию выше",
          <IconArrowUp size={18} stroke={2} />,
          { direction: "up" },
        )}
        {actionButton(
          "move-item",
          "Переместить позицию ниже",
          <IconArrowDown size={18} stroke={2} />,
          { direction: "down" },
        )}
        {actionButton(
          "duplicate-item",
          "Дублировать позицию",
          <IconCopy size={18} stroke={2} />,
        )}
        {actionButton(
          "delete-item",
          "Удалить позицию",
          <IconTrash size={18} stroke={2} />,
          {},
          "red",
        )}
      </Group>

      {error ? (
        <Notification
          type="error"
          title="Позиция не сохранена"
          message={
            error +
            " Изменения остались в полях — исправьте значение и попробуйте снова."
          }
          resetKey={fetcher.data}
        />
      ) : null}

      {!isMaterial && showMaterials && materialOptions.length > 0 ? (
        <details>
          <summary
            style={{
              display: "flex",
              alignItems: "center",
              cursor: "pointer",
              fontWeight: 600,
              paddingInline: 4,
            }}
          >
            Материалы работы
          </summary>
          <Paper withBorder p="sm" radius="sm" mt="xs">
            <attachAction.Form method="post" action={action}>
              <input type="hidden" name="intent" value="attach-material" />
              <input type="hidden" name="estimateId" value={estimateId} />
              <input type="hidden" name="sectionId" value={sectionId} />
              <input type="hidden" name="itemId" value={item.id} />
              <Stack gap="sm">
                <NativeSelect
                  label="Материал в работу"
                  name="materialPriceItemId"
                  data={materialOptions.map((entry) => ({
                    value: entry.id,
                    label: entry.name + " · " + entry.priceLabel,
                  }))}
                  required
                />
                <Group grow align="flex-end" gap="sm" wrap="wrap">
                  <TextInput
                    label="Норма материала"
                    name="norm"
                    inputMode="decimal"
                    defaultValue="1"
                    required
                  />
                  <TextInput
                    label="Отходы материала, %"
                    name="waste"
                    inputMode="decimal"
                    defaultValue="0"
                  />
                </Group>
                <Button
                  type="submit"
                  variant="light"
                  loading={attachAction.state !== "idle"}
                  w={{ base: "100%", sm: "auto" }}
                >
                  Добавить материал
                </Button>
                {attachAction.data?.error ? (
                  <Text size="sm" c="red">
                    {attachAction.data.error}
                  </Text>
                ) : null}
              </Stack>
            </attachAction.Form>
          </Paper>
        </details>
      ) : null}
    </Box>
  );
}

/**
 * The line total and the visibility badge are the only parts of a row that
 * follow another field. They read the draft state directly, so typing does not
 * render the whole row again.
 */
function LineTotal({
  sectionIndex,
  itemIndex,
}: {
  sectionIndex: number;
  itemIndex: number;
}) {
  const { totals } = useDraftView();
  const total =
    totals.sections[sectionIndex]?.lines[itemIndex]?.totalMinor ?? 0;

  return (
    <Text fw={600} size="sm" ta="right" style={{ overflowWrap: "anywhere" }}>
      {formatRub(total)}
    </Text>
  );
}

/** The client-visible state flips as soon as the checkbox does. */
function ClientVisibilityBadge({ item }: { item: EstimateItemLineView }) {
  const { drafts } = useDraftView();
  const visible = drafts[item.id]?.clientVisible ?? item.clientVisible;

  if (visible) return null;

  return (
    <Badge size="xs" variant="light" color="orange">
      Скрыто от клиента
    </Badge>
  );
}

/** A material follows its work: its quantity is shown, never typed. */
function MaterialQuantityField({ item }: { item: EstimateItemLineView }) {
  const { quantities } = useDraftView();
  const value = formatQuantityMilli(
    quantities.get(item.id) ?? item.quantityMilli,
  );

  return (
    <TextInput
      label="Количество материала"
      name="quantity"
      value={value}
      readOnly
      size="sm"
    />
  );
}
