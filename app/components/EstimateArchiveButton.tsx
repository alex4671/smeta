import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { Form, useNavigation } from "react-router";

import { submissionPhase } from "~/lib/utils/forms";

type EstimateArchiveButtonProps = {
  estimateId: string;
  title: string;
  /** True when the row is already archived, so the button restores it. */
  archived: boolean;
  /** The route that owns the archive action. */
  action: string;
};

/**
 * Archiving hides an estimate from the live list, so it asks first — but it
 * is reversible, unlike deleting. The dialog closes when the loader
 * revalidates and the row leaves the current filter.
 */
export function EstimateArchiveButton({
  estimateId,
  title,
  archived,
  action,
}: EstimateArchiveButtonProps) {
  const [opened, setOpened] = useState(false);
  const navigation = useNavigation();
  const intent = archived ? "unarchive" : "archive";
  const moving =
    submissionPhase(navigation, { path: action, intent }).phase ===
    "submitting";

  return (
    <>
      <Button
        type="button"
        variant="subtle"
        size="sm"
        style={{ minHeight: 44 }}
        onClick={() => setOpened(true)}
      >
        {archived ? "Из архива" : "В архив"}
      </Button>

      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title={archived ? "Вернуть смету из архива?" : "Убрать смету в архив?"}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {archived
              ? `Смета «${title}» снова появится в активных.`
              : `Смета «${title}» уйдёт из списка активных. Её можно вернуть из архива, данные сохранятся.`}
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
              <input type="hidden" name="intent" value={intent} />
              <input type="hidden" name="estimateId" value={estimateId} />
              <Button type="submit" loading={moving} style={{ minHeight: 44 }}>
                {archived ? "Вернуть из архива" : "Убрать в архив"}
              </Button>
            </Form>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
