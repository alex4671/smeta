import { Anchor, Box, Button, Container, Group, Stack } from "@mantine/core";
import { Link, Outlet } from "react-router";

import { SiteFooter } from "../components/SiteFooter";

/**
 * Public legal surface. It has no auth middleware and no loader, so every
 * document renders for a signed-out visitor, including a payment provider's
 * reviewer. The shared footer keeps the documents reachable from the app.
 */
export default function LegalLayout() {
  return (
    <Stack gap={0} style={{ minHeight: "100vh" }}>
      <Box
        component="header"
        py="sm"
        style={{
          borderBottom: "1px solid var(--mantine-color-default-border)",
        }}
      >
        <Container size="md">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Anchor component={Link} to="/" underline="never" c="bright">
              <Box component="span" fw={700} fz="lg">
                Смета
              </Box>
            </Anchor>
            <Group gap="sm">
              <Button component={Link} to="/legal" variant="subtle" size="sm">
                Документы
              </Button>
              <Button component={Link} to="/signup" size="sm">
                Создать смету
              </Button>
            </Group>
          </Group>
        </Container>
      </Box>

      <Box component="main" style={{ flex: 1 }}>
        <Container size="md" py={{ base: "lg", sm: 48 }}>
          <Outlet />
        </Container>
      </Box>

      <SiteFooter />
    </Stack>
  );
}
