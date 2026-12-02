import { Anchor, Button, Group, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import { Section } from "./Section";

/**
 * Data export and the privacy route. Deletion keeps its own section below, so
 * a person reads the consequence before pressing the destructive button.
 */
export function AccountDataSection() {
  return (
    <Section
      title="Данные и конфиденциальность"
      description="Скачайте копию своих данных или прочитайте, как они обрабатываются."
    >
      <Stack gap="sm">
        <Group gap="sm" wrap="wrap">
          <Button component="a" href="/account/export" variant="default">
            Скачать данные (JSON)
          </Button>
          <Button component={Link} to="/legal/privacy" variant="subtle">
            Политика конфиденциальности
          </Button>
        </Group>
        <Text size="sm" c="dimmed">
          Выгрузка содержит профиль, сметы, историю платежей и согласий. Токен
          сохранённой карты в неё не попадает. Удаление аккаунта — в разделе
          ниже; его правила описаны в{" "}
          <Anchor component={Link} to="/legal/privacy">
            политике
          </Anchor>
          .
        </Text>
      </Stack>
    </Section>
  );
}
