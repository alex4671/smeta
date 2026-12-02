import {
  Badge,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Form } from "react-router";

import { ESTIMATE_TEMPLATES } from "../../lib/estimates/templates";

/**
 * Template cards for the empty states. Each card posts to the normal creation
 * route, so a template still goes through the free-limit transaction and the
 * copy is a real editable estimate.
 */
export function TemplateStartCards() {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
      {ESTIMATE_TEMPLATES.map((template) => {
        const itemCount = template.sections.reduce(
          (total, section) => total + section.items.length,
          0,
        );

        return (
          <Paper key={template.id} withBorder p="lg" radius="md">
            <Stack gap="sm" h="100%" justify="space-between">
              <Stack gap="xs">
                <Group justify="space-between" gap="xs" wrap="nowrap">
                  <Title order={3} size="h6">
                    {template.title}
                  </Title>
                  <Badge variant="light" style={{ flexShrink: 0 }}>
                    {itemCount} поз.
                  </Badge>
                </Group>
                <Text size="sm" c="dimmed">
                  {template.description}
                </Text>
              </Stack>

              <Form method="post" action="/estimates/new">
                <input type="hidden" name="intent" value="create-template" />
                <input type="hidden" name="templateId" value={template.id} />
                <Button
                  type="submit"
                  variant="light"
                  fullWidth
                  aria-label={"Создать из шаблона «" + template.title + "»"}
                  style={{ minHeight: 44 }}
                >
                  Создать
                </Button>
              </Form>
            </Stack>
          </Paper>
        );
      })}
    </SimpleGrid>
  );
}
