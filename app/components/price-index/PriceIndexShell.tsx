import {
  Alert,
  Anchor,
  Box,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import { SiteFooter } from "../SiteFooter";

/**
 * The public shell of the price index. It has no session, no app chrome and no
 * customer data: a visitor arrives from search, reads a market figure, and can
 * leave or start their own estimate.
 */
export function PriceIndexShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <Box
      style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}
    >
      <Container size="md" py={{ base: "lg", sm: 48 }} style={{ flex: 1 }}>
        <Stack gap="lg">
          <Anchor component={Link} to="/" fw={700}>
            Смета
          </Anchor>
          <Stack gap="xs">
            <Title order={1} size="h2" style={{ textWrap: "balance" }}>
              {title}
            </Title>
            <Text c="dimmed">{intro}</Text>
          </Stack>
          {children}
          <Paper withBorder p="md" radius="md">
            <Stack gap="xs">
              <Title order={2} size="h5">
                Как считается индекс
              </Title>
              <Text size="sm" c="dimmed">
                Цены присылают подрядчики из своих прайс-листов. Сервис
                обезличивает данные: не публикуются ни названия бригад, ни
                контакты, ни отдельные сметы. Показывается медиана и диапазон
                половины цен. Если наблюдений меньше десяти или они пришли
                меньше чем от трёх подрядчиков, вместо цифр стоит «мало данных».
              </Text>
            </Stack>
          </Paper>
          <Alert variant="light" title="Сравните со своей ценой">
            <Stack gap="sm" align="flex-start">
              <Text size="sm">
                Соберите смету по своим расценкам и отправьте заказчику
                аккуратный PDF. Регистрация бесплатна.
              </Text>
              <Group gap="sm">
                <Button component={Link} to="/signup" style={{ minHeight: 44 }}>
                  Попробовать Смету
                </Button>
                <Button
                  component={Link}
                  to="/audit"
                  variant="default"
                  style={{ minHeight: 44 }}
                >
                  Проверить смету
                </Button>
              </Group>
            </Stack>
          </Alert>
          <Anchor component={Link} to="/ceny" size="sm">
            Все регионы и категории
          </Anchor>
        </Stack>
      </Container>
      <SiteFooter />
    </Box>
  );
}
