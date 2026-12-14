import { Container } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The page root for every authenticated screen: one `xl` container with the
 * editor's vertical padding (`py="md"`). Pages never add their own outer
 * padding; spacing between sections comes from `PageGrid` or a
 * `Stack gap="lg"`.
 */
export function PageShell({
  children,
  className,
}: {
  children: ReactNode;
  /** Extra class for the container (e.g. `estimate-editor-shell`). */
  className?: string;
}) {
  return (
    <Container size="xl" py="md" className={className}>
      {children}
    </Container>
  );
}
