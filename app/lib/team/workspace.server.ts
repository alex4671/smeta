import type { MiddlewareFunction } from "react-router";

import { requireSession } from "../auth/session.server";
import {
  canAccessClient,
  canAccessEstimate,
  canAccessObject,
  getWorkspace,
} from "./team.server";
import {
  runWithWorkspace,
  workspaceContext,
  type Workspace,
} from "./workspace-context.server";

/**
 * Route-level gates no data query can express. A member who reaches a settings
 * page, the price list without the price-list role, or an unassigned estimate
 * gets the same 404 a stranger gets; the role never answers "forbidden",
 * because that would confirm the row exists.
 */
const OWNER_ONLY_PREFIXES = [
  // /account stays available to a member: password, email, sessions, export
  // and deletion are personal, not the owner's data. Owner-only sections are
  // hidden inside the page.
  "/billing",
  "/profile",
  "/pro",
  "/brigade",
  "/invite",
  "/team",
  "/analytics",
  "/sales",
  "/integrations",
  "/branding",
  "/floor-plans",
  "/audit",
] as const;

/** Route words under a collection that are pages, not row ids. */
const RESERVED_ESTIMATE_SEGMENTS = new Set(["new", "ai", "import"]);

function notFound(): never {
  throw new Response("Не найдено", {
    status: 404,
    statusText: "Not Found",
  });
}

/** Single-fetch appends `.data` to the last segment; the route is the same. */
function routePathname(pathname: string): string {
  return pathname.endsWith(".data")
    ? pathname.slice(0, -".data".length)
    : pathname;
}

function segmentsOf(pathname: string): string[] {
  return pathname.split("/").filter(Boolean);
}

function startsWithPath(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export async function enforcePath(workspace: Workspace, rawPathname: string) {
  if (workspace.role === "owner") return;

  const pathname = routePathname(rawPathname);

  if (OWNER_ONLY_PREFIXES.some((prefix) => startsWithPath(pathname, prefix))) {
    notFound();
  }

  if (
    workspace.permissions.priceList === "none" &&
    startsWithPath(pathname, "/price-list")
  ) {
    notFound();
  }

  // Supplier prices and purchase totals are money the role may not see.
  if (!workspace.permissions.money && pathname.endsWith("/procurement")) {
    notFound();
  }

  const segments = segmentsOf(pathname);
  const [collection, id] = segments;

  if (
    collection === "estimates" &&
    id &&
    !RESERVED_ESTIMATE_SEGMENTS.has(id) &&
    !(await canAccessEstimate(workspace, id))
  ) {
    notFound();
  }

  if (
    collection === "objects" &&
    id &&
    !(await canAccessObject(workspace, id))
  ) {
    notFound();
  }

  if (
    collection === "clients" &&
    id &&
    !(await canAccessClient(workspace, id))
  ) {
    notFound();
  }
}

/**
 * Resolve the actor's workspace after `requiredAuth`, deny role-forbidden
 * paths, and hand both the React context and the async-local store to the
 * loaders, actions and domain queries of this request.
 */
export const workspaceAuth: MiddlewareFunction<Response> = async (
  { request, context },
  next,
) => {
  const session = requireSession(context);
  const workspace = await getWorkspace(session.user.id);

  await enforcePath(workspace, new URL(request.url).pathname);

  context.set(workspaceContext, workspace);

  return runWithWorkspace(workspace, next);
};
