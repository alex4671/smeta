import { Container } from "@mantine/core";
import { Outlet } from "react-router";

import { MarketingShell } from "../components/marketing/MarketingShell";

/**
 * Public legal surface. It has no auth middleware and no loader, so every
 * document renders for a signed-out visitor, including a payment provider's
 * reviewer. The shared footer keeps the documents reachable from the app.
 */
export default function LegalLayout() {
  return (
    <MarketingShell>
      <Container size="md" py={{ base: "xl", sm: 64 }}>
        <Outlet />
      </Container>
    </MarketingShell>
  );
}
