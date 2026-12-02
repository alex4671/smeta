import { Button } from "@mantine/core";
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
      style={{ minHeight: 44 }}
    >
      Отменить
    </Button>
  );
}
