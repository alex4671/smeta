import { ActionIcon, Button, Tooltip } from "@mantine/core";
import IconArrowBackUp from "@tabler/icons-react/icons/IconArrowBackUp";

import { useEditorOfflineDraft } from "./EditorOfflineDraft";

/** Undo the last tracked meta, item or adjustment change. */
export function UndoButton({ compact = false }: { compact?: boolean }) {
  const { undo, undoAvailable } = useEditorOfflineDraft();

  return (
    <Button
      type="button"
      variant="default"
      onClick={undo}
      disabled={!undoAvailable}
      leftSection={compact ? undefined : <IconArrowBackUp size={18} />}
      aria-label="Отменить последнее изменение"
      title="Отменить последнее изменение"
    >
      Отменить
    </Button>
  );
}

/**
 * The same undo in the sidebar's compact row. The accessible name stays the
 * sentence, so the tooltip and a screen reader say the same thing.
 */
export function UndoIconButton() {
  const { undo, undoAvailable } = useEditorOfflineDraft();

  return (
    <Tooltip label="Отменить последнее изменение">
      <ActionIcon
        type="button"
        variant="default"
        size="lg"
        onClick={undo}
        disabled={!undoAvailable}
        aria-label="Отменить последнее изменение"
      >
        <IconArrowBackUp size={18} stroke={2} />
      </ActionIcon>
    </Tooltip>
  );
}
