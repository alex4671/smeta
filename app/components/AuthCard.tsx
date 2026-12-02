import { Container, Paper, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The frame every signed-out page shares: the product header and the bordered
 * card. The layouts own the guard (guest-only or open), not this component.
 */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <Container size={420} py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Stack gap={4} align="center">
          <Title order={1} size="h3">
            Starter
          </Title>
          <Text c="dimmed" size="sm">
            React Router с файловыми маршрутами и Mantine.
          </Text>
        </Stack>
        <Paper withBorder p="xl" radius="md">
          {children}
        </Paper>
      </Stack>
    </Container>
  );
}
