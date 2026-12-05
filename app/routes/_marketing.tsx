import { Outlet } from "react-router";

/**
 * Pathless layout for the public marketing pages. The leading underscore keeps
 * every child at its existing URL while grouping the SEO and content pages
 * under one route that can grow shared chrome without an extra path segment.
 */
export default function MarketingLayout() {
  return <Outlet />;
}
