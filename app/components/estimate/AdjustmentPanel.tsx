import {
  Button,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useState } from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type { EditorActionData } from "../../lib/estimates/editor-types";
import type { AdjustmentKind } from "../../lib/estimates/totals";
import { formatPercentBp, parsePercentBp } from "../../lib/utils/percent";
import { Notification } from "../Notification";
import { useDraftActions } from "./EstimateDrafts";
import { SaveStatus } from "./SaveStatus";

type AdjustmentPanelProps = {
  action: string;
  kind: AdjustmentKind;
  basisPoints: number;
};

/** The one document-level discount or markup, saved like every other block. */
export function AdjustmentPanel({
  action,
  kind: initialKind,
  basisPoints: initialBasisPoints,
}: AdjustmentPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const {
    dirtyRef: autosaveDirtyRef,
    formRef: autosaveFormRef,
    markDirty: autosaveMarkDirty,
    saving: autosaveSaving,
    schedule: autosaveSchedule,
    submitNow: autosaveSubmitNow,
  } = useAutosave(fetcher);
  const { reportAdjustment } = useDraftActions();
  const [kind, setKind] = useState<AdjustmentKind>(initialKind);
  const [percent, setPercent] = useState(
    initialKind === "none" ? "" : formatPercentBp(initialBasisPoints),
  );
  const error = fetcher.data?.error;

  const schedule = () => {
    autosaveMarkDirty();
    autosaveSchedule();
  };

  const changeKind = (value: string) => {
    const nextKind: AdjustmentKind =
      value === "discount" || value === "markup" ? value : "none";
    const nextPercent =
      nextKind !== "none" && percent.length === 0 ? "0" : percent;

    setKind(nextKind);
    setPercent(nextPercent);
    reportAdjustment(
      nextKind,
      nextKind === "none" ? 0 : (parsePercentBp(nextPercent) ?? 0),
    );
    schedule();
  };

  const changePercent = (value: string) => {
    setPercent(value);
    reportAdjustment(kind, parsePercentBp(value) ?? 0);
    schedule();
  };

  const blur = () => {
    if (autosaveDirtyRef.current) autosaveSubmitNow();
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Скидка или наценка
          </Title>
          <Text size="sm" c="dimmed">
            Процент применяется ко всему итогу один раз, если выбрана скидка или
            наценка.
          </Text>
        </Stack>

        {error ? (
          <Notification
            type="error"
            title="Скидка не сохранена"
            message={
              error +
              " Изменения остались в форме — исправьте значение и попробуйте снова."
            }
            resetKey={fetcher.data}
          />
        ) : null}

        <form
          ref={autosaveFormRef}
          method="post"
          action={action}
          data-draft-key="adjustment"
          onSubmit={(event) => {
            event.preventDefault();
            autosaveSubmitNow();
          }}
        >
          <input type="hidden" name="intent" value="set-adjustment" />
          <Group align="flex-end" gap="md" wrap="wrap">
            <NativeSelect
              label="Что применить"
              name="adjustmentKind"
              value={kind}
              onChange={(event) => changeKind(event.currentTarget.value)}
              onBlur={blur}
              data={[
                { value: "none", label: "Без скидки и наценки" },
                { value: "discount", label: "Скидка" },
                { value: "markup", label: "Наценка" },
              ]}
              w={{ base: "100%", sm: 240 }}
            />
            <TextInput
              label="Процент"
              name="adjustmentPercent"
              inputMode="decimal"
              value={percent}
              onChange={(event) => changePercent(event.currentTarget.value)}
              onBlur={blur}
              w={{ base: "100%", sm: 160 }}
              required={kind !== "none"}
            />
            <Button type="submit" variant="default" className="no-js-only">
              Сохранить
            </Button>
          </Group>
          <SaveStatus saving={autosaveSaving} error={error} />
        </form>
      </Stack>
    </Paper>
  );
}
