import { Button, Container, Stack, Text, Title } from "@mantine/core";
import { data, Link } from "react-router";

/**
 * Catch-all route for unmatched URLs. Returning a 404 from the loader keeps
 * the page inside the router layout while still answering with a real 404
 * status (instead of a 200 that merely looks like "not found").
 */
export function loader() {
  return data(null, { status: 404 });
}

export function meta() {
  return [{ title: "404 – Страница не найдена" }];
}

export default function NotFound() {
  return (
    <Container size="xl" py="xl">
      <Stack gap="sm">
        <Title order={1}>404</Title>
        <Text>Запрошенная страница не найдена.</Text>
        <Button component={Link} to="/" variant="light" w="fit-content">
          На главную
        </Button>
      </Stack>
    </Container>
  );
}
