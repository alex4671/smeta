import { AsyncLocalStorage } from "node:async_hooks";

import { createContext, type RouterContextProvider } from "react-router";

import {
  teamPermissions,
  teamRoleLabel,
  type TeamPermissions,
  type TeamRole,
} from "./team";

/**
 * The workspace a signed-in request acts in.
 *
 * Most accounts own their workspace: `ownerId === actorId` and the role is
 * `owner`. A team member has the owner's id as the data scope and their own id
 * as the actor, so every existing owner-scoped query keeps working while the
 * role and the assignment rules narrow what the member may see.
 */
export type Workspace = {
  ownerId: string;
  actorId: string;
  role: TeamRole;
  permissions: TeamPermissions;
  /** The `team_member` row; null for the owner. */
  memberId: string | null;
};

/** The safe projection the browser receives; no actor id, no email. */
export type WorkspaceSummary = {
  ownerId: string;
  role: TeamRole;
  roleLabel: string;
  permissions: TeamPermissions;
};

export const workspaceContext = createContext<Workspace | null>(null);

/**
 * The same workspace for code that has no React Router context: the domain
 * modules that filter list queries. It is request-scoped by AsyncLocalStorage,
 * so two concurrent requests in one process never see each other's member.
 */
const storage = new AsyncLocalStorage<Workspace>();

export function runWithWorkspace<T>(workspace: Workspace, run: () => T): T {
  return storage.run(workspace, run);
}

/** Null outside a request (unit tests) or for the owner. */
export function currentWorkspace(): Workspace | null {
  return storage.getStore() ?? null;
}

export function requireWorkspace(
  context: Readonly<RouterContextProvider>,
): Workspace {
  const workspace = context.get(workspaceContext);

  if (!workspace) {
    throw new Error(
      "requireWorkspace requires the _app workspace middleware to run first",
    );
  }

  return workspace;
}

export function workspaceSummary(workspace: Workspace): WorkspaceSummary {
  return {
    ownerId: workspace.ownerId,
    role: workspace.role,
    roleLabel: teamRoleLabel(workspace.role),
    permissions: workspace.permissions,
  };
}

/**
 * The workspace for a route that already has the user id. Outside a request
 * (unit tests calling a loader directly) it is the owner workspace, which is
 * also what an ordinary account always gets.
 */
export function workspaceFor(
  context: Readonly<RouterContextProvider>,
  ownerId: string,
): Workspace {
  // Route unit tests pass a plain object; a context provider is the only thing
  // that can carry a workspace, so anything else is the owner view.
  const provider = context as { get?: (key: unknown) => unknown };
  const workspace =
    typeof provider.get === "function"
      ? (provider.get(workspaceContext) as Workspace | null | undefined)
      : null;

  return workspace ?? ownerWorkspace(ownerId);
}

/** The owner workspace used when no team membership exists. */
export function ownerWorkspace(userId: string): Workspace {
  return {
    ownerId: userId,
    actorId: userId,
    role: "owner",
    permissions: teamPermissions("owner"),
    memberId: null,
  };
}
