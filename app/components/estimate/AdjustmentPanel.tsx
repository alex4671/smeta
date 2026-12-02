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
import { SaveStatus } from "./SaveStatus";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type AdjustmentPanelProps = {
  action: string;
  kind: AdjustmentKind;
  basisPoints: number;
  onDraftChange: (kind: AdjustmentKind, basisPoints: number) => void;
};

/** The one document-level discount or markup, saved like every other block. */
export function AdjustmentPanel({
  action,
  kind: initialKind,
  basisPoints: initialBasisPoints,
  onDraftChange,
}: AdjustmentPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const autosave = useAutosave(fetcher);
  const [kind, setKind] = useState<AdjustmentKind>(initialKind);
  const [percent, setPercent] = useState(
    initialKind === "none" ? "" : formatPercentBp(initialBasisPoints),
  );
  const error = fetcher.data?.error;

  const schedule = () => {
    autosave.markDirty();
    autosave.schedule();
  };

  const changeKind = (value: string) => {
    const nextKind: AdjustmentKind =
      value === "discount" || value === "markup" ? value : "none";
    const nextPercent =
      nextKind !== "none" && percent.length === 0 ? "0" : percent;

    setKind(nextKind);
    setPercent(nextKind === "none" ? "" : nextPercent);
    onDraftChange(
      nextKind,
      nextKind === "none" ? 0 : (parsePercentBp(nextPercent) ?? 0),
    );
    schedule();
  };

  const changePercent = (value: string) => {
    setPercent(value);
    onDraftChange(kind, parsePercentBp(value) ?? 0);
    schedule();
  };

  const blur = () => {
    if (autosave.dirtyRef.current) autosave.submitNow();
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Скидка или наценка
          </Title>
          <Text size="sm" c="dimmed">
            Процент применяется ко всему итогу один раз.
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
          ref={autosave.formRef}
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            autosave.submitNow();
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
              styles={TOUCH_INPUT}
              w={{ base: "100%", sm: 240 }}
            />
            {kind === "none" ? null : (
              <TextInput
                label="Процент"
                name="adjustmentPercent"
                inputMode="decimal"
                value={percent}
                onChange={(event) => changePercent(event.currentTarget.value)}
                onBlur={blur}
                styles={TOUCH_INPUT}
                w={{ base: "100%", sm: 160 }}
                required
              />
            )}
            <Stack gap={4} align="flex-start">
              <Button type="submit" variant="default" className="no-js-only">
                Сохранить
              </Button>
              <SaveStatus saving={autosave.saving} error={error} />
            </Stack>
          </Group>
        </form>
      </Stack>
    </Paper>
  );
}
