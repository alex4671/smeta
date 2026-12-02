import { serve } from "srvx";

import { createServer } from "./server/app.js";

// A custom server instead of `react-router-serve` so the app can run behind a
// TLS-terminating proxy. `trustProxy` builds each request URL from
// X-Forwarded-Proto/Host. Without it React Router sees `http://…` while the
// browser's Origin is `https://…` and rejects every action as a CSRF mismatch
// (400 Bad Request).
const build = { ...(await import("./build/server/index.js")) };

const { fetch, middleware } = createServer({ build, env: process.env });

serve({
  port: Number(process.env.PORT) || 3000,
  trustProxy: true,
  fetch,
  middleware,
});
