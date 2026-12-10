import { Container, Paper, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The frame every signed-out page shares: the product header and the bordered
 * card. The layouts own the guard (guest-only or open), not this component.
 */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <main id="main-content">
      <Container size={420} py={{ base: "xl", sm: 80 }}>
        <Stack gap="lg">
          <Stack gap={4} align="center">
            <Text fw={800} size="xl" style={{ letterSpacing: "-0.02em" }}>
              Смета
            </Text>
            <Text c="dimmed" size="sm">
              Сметы для ремонтных бригад и мастеров.
            </Text>
          </Stack>
          <Paper withBorder p="xl" radius="md">
            {children}
          </Paper>
        </Stack>
      </Container>
    </main>
  );
}
