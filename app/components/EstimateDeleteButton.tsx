import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { Form, useNavigation } from "react-router";

import { submissionPhase } from "~/lib/utils/forms";

type EstimateDeleteButtonProps = {
  estimateId: string;
  title: string;
  /** The route that owns the delete action. */
  action: string;
};

/**
 * Deleting an estimate is irreversible, so the button opens a confirmation
 * step. The modal stays open while the POST is in flight; the row unmounts
 * when the loader revalidates, taking the dialog with it.
 */
export function EstimateDeleteButton({
  estimateId,
  title,
  action,
}: EstimateDeleteButtonProps) {
  const [opened, setOpened] = useState(false);
  const navigation = useNavigation();
  const deleting =
    submissionPhase(navigation, { path: action, intent: "delete" }).phase ===
    "submitting";

  return (
    <>
      <Button
        type="button"
        color="red"
        variant="subtle"
        size="sm"
        style={{ minHeight: 44 }}
        onClick={() => setOpened(true)}
      >
        Удалить
      </Button>

      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title="Удалить смету?"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Смета «{title}» будет удалена вместе с разделами и позициями. Это
            действие нельзя отменить.
          </Text>
          <Group justify="flex-end">
            <Button
              type="button"
              variant="default"
              style={{ minHeight: 44 }}
              onClick={() => setOpened(false)}
            >
              Отмена
            </Button>
            <Form method="post">
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="estimateId" value={estimateId} />
              <Button
                type="submit"
                color="red"
                loading={deleting}
                style={{ minHeight: 44 }}
              >
                Удалить навсегда
              </Button>
            </Form>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
