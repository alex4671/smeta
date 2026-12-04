#!/usr/bin/env node
/**
 * One webServer preparation step for Playwright: reset this run's database,
 * migrate it, and build only when the parent has not already built a shared
 * build/. Sharded runs set SKIP_E2E_BUILD=1 after building once, so three
 * servers do not race to write build/.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

function runNode(script) {
  execFileSync(process.execPath, [script], { stdio: "inherit" });
}

runNode("scripts/reset-e2e-db.mjs");
runNode("scripts/migrate.mjs");

if (process.env.SKIP_E2E_BUILD === "1") {
  if (!existsSync("build/client") || !existsSync("build/server/index.js")) {
    console.error(
      "[e2e] SKIP_E2E_BUILD=1 but build/ is missing; run npm run build first.",
    );
    process.exit(1);
  }

  console.log("[e2e] reusing the existing build/");
} else {
  execFileSync(
    process.platform === "win32" ? "cmd.exe" : "npm",
    process.platform === "win32"
      ? ["/d", "/s", "/c", "npm run build"]
      : ["run", "build"],
    { stdio: "inherit" },
  );
}
