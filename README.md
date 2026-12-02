# Welcome to React Router!

A modern, production-ready template for building full-stack React applications using React Router.

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/remix-run/react-router-templates/tree/main/default)

## Features

- 🚀 Server-side rendering
- ⚡️ Hot Module Replacement (HMR)
- 📦 Asset bundling and optimization
- 🔄 Data loading and mutations
- 🔒 TypeScript by default
- 🎉 Mantine for UI components and styling
- 🗂️ File-system routes
- 📖 [React Router docs](https://reactrouter.com/)

## Getting Started

### Installation

Install the dependencies:

```bash
npm install
```

### Development

Start the development server with HMR:

```bash
npm run dev
```

Your application will be available at `http://localhost:5173`.

## Building for Production

Create a production build:

```bash
npm run build
```

## Deployment

### Docker Deployment

To build and run using Docker:

```bash
docker build -t my-app .

# Run the container
docker run -p 3000:3000 my-app
```

The containerized application can be deployed to any platform that supports Docker, including:

- AWS ECS
- Google Cloud Run
- Azure Container Apps
- Digital Ocean App Platform
- Fly.io
- Railway

### DIY Deployment

If you're familiar with deploying Node applications, the built-in app server is production-ready.

Make sure to deploy the output of `npm run build`

```
├── package.json
├── package-lock.json (or pnpm-lock.yaml, or bun.lockb)
├── build/
│   ├── client/    # Static assets
│   └── server/    # Server-side code
```

## Email

Transactional email goes through Nightmail, rendered from the React Email
templates in `emails/`. Put `NIGHTMAIL_API_KEY` and
`NIGHTMAIL_FROM_EMAIL` in the gitignored `.env` (or the host's secrets);
both are server-only and never reach the browser.

Preview and edit the templates with live reload:

```bash
npm run email:dev
```

Send a template; its subject, HTML and plain-text fallback are filled in:

```ts
import { sendTemplateEmail } from "~/lib/email/send-template.server";

await sendTemplateEmail({
  template: "welcome",
  props: { name: "Alex" },
  to: "member@example.com",
  idempotencyKey: "welcome-user-123",
});
```

`template` and `props` are checked together: `welcome` takes a name, and
`password-reset` takes a name and a reset URL. Use `sendEmail` from
`app/lib/email/nightmail.server.ts` for raw HTML or plain-text mail.

A `202` means queued, not delivered. `alexs-ts.nightmail.email` is the
workspace's built-in domain: until a domain of your own verifies, it sends only
to workspace members' sign-in addresses, up to 10 a day, and plain
transactional mail only (no attachments, custom headers or Reply-To). Add and
verify your own domain before emailing anyone else.

## Authentication

Better Auth runs behind server code; routes never call it directly, except
the mounted OAuth callback. The credential flow lives in
`app/lib/auth/credential-flow.server.ts`, the account flow in
`app/lib/auth/account.server.ts`, and the request guards in
`app/lib/auth/session.server.ts`.

| Route                                 | Purpose                                                |
| ------------------------------------- | ------------------------------------------------------ |
| `/signup`, `/login`                   | Create an account, sign in                             |
| `GET /auth/yandex`                    | Start Yandex sign-in                                   |
| `/forgot-password`, `/reset-password` | Account recovery (30 minute token)                     |
| `/verify-email`                       | Confirmation links for sign-up and email changes       |
| `/account`                            | Name, email, password, active sessions, delete account |
| `POST /api/logout`                    | Sign out                                               |
| `GET /api/auth/callback/yandex`       | Yandex OAuth callback handled by Better Auth           |

### Yandex OAuth

The login and signup pages offer `Continue with Yandex` when
`YANDEX_CLIENT_ID` and `YANDEX_CLIENT_SECRET` are set. Create one Yandex app
per origin at <https://oauth.yandex.com> with **For user authorization**, the
**Web services** platform, the redirect URI
`<BETTER_AUTH_URL>/api/auth/callback/yandex`, and the `login:info`,
`login:email` and `login:avatar` scopes.

Use separate apps for localhost and production: the localhost credentials go
in the gitignored `.env.local`, and the production credentials go in the host's
environment (which also needs `BETTER_AUTH_URL=https://st.kulchenko.space`).
The callback is the only Better Auth HTTP endpoint mounted; the rest of the
flow still goes through server code. Yandex does not send an
`email_verified` claim, so the address it returns is treated as verified; a
first Yandex sign-in links to an existing account only when that account has
already verified the same email address.

An account created only through Yandex has no password credential. Its account
page offers **Set password** instead of change-password, and deletion asks for
an explicit confirmation rather than a password it never had.

Sign-up and new addresses receive a verification email, and unconfirmed
accounts see a reminder on the dashboard. Sign-in is not gated by default; a
deployment can require a confirmed address by setting
`AUTH_REQUIRE_EMAIL_VERIFICATION=true`. Development and the test suite never
gate, because they have no mail delivery.

Before turning verification on for existing accounts, mark addresses you trust:

```bash
npm run auth:backfill-verified -- --before 2026-01-01   # accounts older than a cut-off
npm run auth:backfill-verified -- --all                # everyone (review first)
```

Reset links are single-use and last 30 minutes. They are built from
`BETTER_AUTH_URL`, so that value must be the origin the app is actually
served from: running `npm start` on port 3000 while it still says
`http://localhost:5173` sends the link to the dev server (or another host),
where the token does not exist and looks instantly expired.

Password rules and the 30 minute reset window live in
`app/lib/auth/password-policy.ts` and `auth.server.ts`. Rate limits for the
credential flows are in `app/lib/auth/rate-limit.server.ts`; they are per
process, matching the single-writer decision in
`docs/adr/0001-sqlite-single-writer.md`. Better Auth's own limiter uses the
`rateLimit` table, so mounting its handler later does not need a schema change.

Better Auth only rate-limits its own HTTP handler, and this app calls
`auth.api.*` directly, which is why the limiter sits in the flows. Auth events
are logged as structured JSON by `app/lib/auth/audit.server.ts`.

Document responses carry a nonce-based Content-Security-Policy. The nonce is
generated per request in the root middleware, given to React Router through
`<ServerRouter nonce>` and to Mantine's colour-scheme script through the root
loader. Inline style attributes keep `'unsafe-inline'` because nonces do not
apply to them.

## Styling

This template comes with [Mantine](https://mantine.dev/) already configured, including the PostCSS preset and `MantineProvider` in `app/root.tsx`.

## Routes

Routes are configured with [file-system routing](https://reactrouter.com/how-to/file-route-conventions) via `flatRoutes` in `app/routes.ts`. Add a file under `app/routes/` to create a route.

## Verification

```bash
npm run verify:fast    # typecheck + lint + format check + unit tests
npm run verify         # + production build + Playwright end-to-end tests
npm run hooks:install  # enable the pre-commit and commit-msg hooks
```

`hooks:install` wires two hooks: `pre-commit` runs `verify:fast`, and
`commit-msg` adds the `Verified:` stamp (or blocks in `enforce` mode). CI
(`.github/workflows/verify.yml`) runs the full `verify` on `main` and every
pull request.

Lint and format directly:

```bash
npm run lint           # oxlint, warnings fail
npm run lint:fix
npm run format         # oxfmt
npm run format:check
```

On a fresh clone, install the browser once: `npx playwright install chromium`.

A passing `npm run verify` writes `.verify/last-run.json`; the commit gate
(`.verify-gate.json`, `observe` by default) stamps the commit with a
`Verified:` trailer or blocks it. See `docs/agents/verification.md`.

---

Built with ❤️ using React Router.
