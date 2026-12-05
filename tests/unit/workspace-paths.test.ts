import { describe, expect, it } from "vitest";

import { teamPermissions } from "../../app/lib/team/team";
import type { Workspace } from "../../app/lib/team/workspace-context.server";
import { enforcePath } from "../../app/lib/team/workspace.server";

const OWNER = "11111111-1111-1111-1111-111111111111";
const ACTOR = "22222222-2222-2222-2222-222222222222";

function workspace(role: "estimator" | "foreman" | "owner"): Workspace {
  return {
    ownerId: OWNER,
    actorId: role === "owner" ? OWNER : ACTOR,
    role,
    permissions: teamPermissions(role),
    memberId: role === "owner" ? null : "33333333-3333-3333-3333-333333333333",
  };
}

async function statusOf(pathname: string, role: Workspace["role"]) {
  try {
    await enforcePath(workspace(role), pathname);
    return 200;
  } catch (error) {
    if (error instanceof Response) return error.status;
    throw error;
  }
}

describe("owner-only workspace paths", () => {
  it("hides branding, floor plans and audit reports from a member", async () => {
    for (const pathname of [
      "/branding",
      "/floor-plans",
      "/floor-plans/abc/file",
      "/audit",
      "/audit/abc/full",
    ]) {
      expect(await statusOf(pathname, "estimator")).toBe(404);
      expect(await statusOf(pathname, "foreman")).toBe(404);
    }
  });

  it("hides the same routes from single-fetch requests", async () => {
    expect(await statusOf("/branding.data", "estimator")).toBe(404);
    expect(await statusOf("/floor-plans.data", "estimator")).toBe(404);
    expect(await statusOf("/floor-plans/abc/file.data", "estimator")).toBe(404);
    expect(await statusOf("/audit/abc/full.data", "estimator")).toBe(404);
  });

  it("still lets an owner reach every route", async () => {
    expect(await statusOf("/branding", "owner")).toBe(200);
    expect(await statusOf("/floor-plans", "owner")).toBe(200);
    expect(await statusOf("/audit", "owner")).toBe(200);
  });

  it("does not turn an allowed collection into a 404", async () => {
    expect(await statusOf("/estimates", "estimator")).toBe(200);
    expect(await statusOf("/objects", "foreman")).toBe(200);
  });
});
