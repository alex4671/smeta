import { Box, Stack } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import type { ReactNode } from "react";

/**
 * The editor's two-column frame. From 62em up a 260px sidebar sits beside
 * the main column and sticks under the header; below that the two stack into
 * one column. The main column is always a `Stack gap="lg"` that may shrink.
 * Pass `sidebar` only when the page has a real sidebar panel; without it the
 * main column spans the full width.
 */
export function PageGrid({
  sidebar,
  children,
}: {
  /** Content for the sticky left column, normally one `SidebarPanel`. */
  sidebar?: ReactNode;
  /** Right-column content, stacked with `gap="lg"`. */
  children: ReactNode;
}) {
  const wide = useMediaQuery("(min-width: 62em)");

  return (
    <Box
      style={{
        display: "grid",
        gridTemplateColumns:
          wide && sidebar ? "260px minmax(0, 1fr)" : "minmax(0, 1fr)",
        gap: 24,
        alignItems: "start",
      }}
    >
      {sidebar ? (
        <Box
          style={
            wide
              ? {
                  position: "sticky",
                  top: 16,
                  maxHeight: "calc(100dvh - 32px)",
                  overflowY: "auto",
                }
              : undefined
          }
        >
          {sidebar}
        </Box>
      ) : null}
      <Stack gap="lg" style={{ minWidth: 0 }}>
        {children}
      </Stack>
    </Box>
  );
}
