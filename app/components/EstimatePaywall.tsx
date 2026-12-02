import { Alert, Button, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import { SERVICE_ATTRIBUTION } from "../lib/estimates/pdf-view";

/**
 * The one paywall a free account sees on the list and after a blocked creation.
 * The limit is decided on the server; this panel only renders the refusal and
 * the way to lift it.
 */
export function EstimatePaywall({
  limit,
  used,
}: {
  limit: number;
  used: number;
}) {
  return (
    <Alert color="blue" variant="light" title="Достигнут лимит бесплатных смет">
      <Stack gap="sm">
        <Text size="sm">
          На бесплатном тарифе можно создать до {limit} смет. Сейчас у вас{" "}
          {used}. Уже созданные сметы остаются доступными: их можно открыть,
          изменить и скачать PDF.
        </Text>
        <Text size="sm">
          Платный тариф снимает ограничение, убирает подпись «
          {SERVICE_ATTRIBUTION}» и включает логотип исполнителя.
        </Text>
        <Button
          component={Link}
          to="/billing"
          variant="light"
          style={{ alignSelf: "flex-start", minHeight: 44 }}
        >
          Перейти к тарифу
        </Button>
      </Stack>
    </Alert>
  );
}
