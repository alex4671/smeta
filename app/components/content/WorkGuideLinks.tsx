import { Anchor, Paper, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

/**
 * The "prices by region" block every work guide ends with. It lives in one
 * component so the wording and the link cannot drift page to page.
 */
export function WorkGuideLinks() {
  return (
    <Paper withBorder radius="md" p="lg">
      <Stack gap={4}>
        <Title order={2} size="h4">
          Цены на работы по регионам
        </Title>
        <Text size="sm" c="dimmed">
          В индексе цен видна медианная стоимость работ по региону, когда по
          нему накопилось достаточно данных из прайсов подрядчиков.
        </Text>
        <Anchor component={Link} to="/ceny" fw={600} w="fit-content">
          Смотреть цены по регионам
        </Anchor>
      </Stack>
    </Paper>
  );
}
