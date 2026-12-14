import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { Form, useNavigation } from "react-router";

import { submissionPhase } from "~/lib/utils/forms";

type EstimateDeleteDialogProps = {
  estimateId: string;
  title: string;
  /** The route that owns the delete action. */
  action: string;
  opened: boolean;
  onClose: () => void;
};

type EstimateDeleteButtonProps = Omit<
  EstimateDeleteDialogProps,
  "opened" | "onClose"
>;

/**
 * Deleting an estimate is irreversible, so the button opens a confirmation
 * step. The modal stays open while the POST is in flight; the row unmounts
 * when the loader revalidates, taking the dialog with it.
 *
 * The dialog is controlled, so a screen that already owns a menu (the editor)
 * can open the same confirmation without a second trigger button.
 */
export function EstimateDeleteDialog({
  estimateId,
  title,
  action,
  opened,
  onClose,
}: EstimateDeleteDialogProps) {
  const navigation = useNavigation();
  const deleting =
    submissionPhase(navigation, { path: action, intent: "delete" }).phase ===
    "submitting";

  return (
    <Modal opened={opened} onClose={onClose} title="Удалить смету?" centered>
      <Stack gap="md">
        <Text size="sm">
          Смета «{title}» будет удалена вместе с разделами и позициями. Это
          действие нельзя отменить.
        </Text>
        <Group justify="flex-end">
          <Button type="button" variant="default" onClick={onClose}>
            Отмена
          </Button>
          <Form method="post">
            <input type="hidden" name="intent" value="delete" />
            <input type="hidden" name="estimateId" value={estimateId} />
            <Button type="submit" color="red" loading={deleting}>
              Удалить навсегда
            </Button>
          </Form>
        </Group>
      </Stack>
    </Modal>
  );
}

/** The uncontrolled trigger: a subtle button next to a list row. */
export function EstimateDeleteButton({
  estimateId,
  title,
  action,
}: EstimateDeleteButtonProps) {
  const [opened, setOpened] = useState(false);

  return (
    <>
      <Button
        type="button"
        color="red"
        variant="subtle"
        size="sm"
        onClick={() => setOpened(true)}
      >
        Удалить
      </Button>

      <EstimateDeleteDialog
        estimateId={estimateId}
        title={title}
        action={action}
        opened={opened}
        onClose={() => setOpened(false)}
      />
    </>
  );
}
