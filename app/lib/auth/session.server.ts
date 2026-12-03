import {
  createContext,
  redirect,
  type MiddlewareFunction,
  type RouterContextProvider,
} from "react-router";

import {
  ownerWorkspace,
  workspaceContext,
  type Workspace,
} from "../team/workspace-context.server";
import { auth, type Session } from "./auth.server";
import { SIGN_IN_PATH, SIGNED_IN_PATH } from "./paths";
import { logPhase } from "./phase-log.server";
import { sessionPhase } from "./session-phase";
import { emailVerificationRequired } from "./verification-policy.server";

/**
 * How `requiredAuth` hands the session to the loaders of the same request.
 * The key stays private: routes never set or read it themselves.
 */
const authContext = createContext<Session | null>(null);

/**
 * Better Auth resolves the session from the request's cookies. Middleware and
 * the route functions for one request share the same Request object, so
 * caching by it collapses repeated lookups into one database read.
 */
const lookups = new WeakMap<Request, Promise<Session | null>>();

/**
 * What a session means for a guard. The deployment switch is read once at
 * import time, exactly where Better Auth reads it, so the guard and the auth
 * layer cannot disagree about whether an unverified address is gated.
 */
function phaseOf(session: Session | null) {
  return sessionPhase(session, {
    verificationRequired: emailVerificationRequired,
  });
}

function getSession(request: Request): Promise<Session | null> {
  let session = lookups.get(request);

  if (!session) {
    session = auth.api
      .getSession({ headers: request.headers })
      .catch((error: unknown) => {
        // A failed lookup must not poison the cache: a retry in the same
        // request (say, an error boundary re-running a loader) should query
        // again rather than replay the rejection.
        lookups.delete(request);
        throw error;
      });
    lookups.set(request, session);
  }

  return session;
}

/**
 * The session if the visitor has one, for public pages that only adapt their
 * call to action. A failed lookup is treated as signed out: a landing page must
 * render for everyone, and nothing here grants access, so a broken auth store
 * must not take the page down. Routes that guard data use `requiredAuth` and
 * still fail loudly.
 */
export async function optionalSession(
  request: Request,
): Promise<Session | null> {
  try {
    return await getSession(request);
  } catch (error) {
    console.error("Session lookup failed on a public page", error);
    return null;
  }
}

/**
 * Re-read the session after a mutation and hand the fresh copy to the loaders.
 *
 * A document POST runs the middleware, the action and the loaders in one
 * request: the middleware reads the session *before* the action changes the
 * user, and `requireSession` hands that copy to every loader. Without this,
 * the response to "save name" would render the old name.
 */
export async function refreshSession(
  context: Readonly<RouterContextProvider>,
  request: Request,
) {
  lookups.delete(request);

  const session = await getSession(request);

  // Route handlers receive a read-only view of the provider; the object is
  // the same one the middleware writes to, and setting it is the only way to
  // hand the loaders a value that postdates the action.
  if (session) (context as RouterContextProvider).set(authContext, session);
}

/**
 * Route middleware that gates the `_app` layout behind a Better Auth session.
 *
 * Loaders run in parallel, so a parent loader cannot protect a child route.
 * Middleware runs before both loaders and actions. Signed-out visitors go to
 * `/login`; a successful sign-in lands them on the dashboard.
 */
export const requiredAuth: MiddlewareFunction<Response> = async (
  { request, context },
  next,
) => {
  const phase = phaseOf(await getSession(request));

  if (phase.phase === "guest") {
    logPhase(
      "session",
      phase.phase,
      "auth_guard",
      phase.phase,
      "rejected",
      "no_session",
    );
    throw redirect(SIGN_IN_PATH);
  }

  logPhase("session", phase.phase, "auth_guard", phase.phase, "applied");
  context.set(authContext, phase.session);
  return next();
};

/**
 * The signed-in session for a loader or action under `_app`, read from what
 * `requiredAuth` put in the request context.
 *
 * Missing context is a wiring bug, not a visitor state: the middleware owns
 * the signed-out redirect, so a route that reaches here without it is mounted
 * outside `_app`. Fail loudly instead of sending the user round the redirect
 * loop and hiding the mistake.
 */
export function requireSession(
  context: Readonly<RouterContextProvider>,
): Session {
  const session = context.get(authContext);

  if (!session) {
    throw new Error(
      "requireSession requires the _app auth middleware to run first",
    );
  }

  return session;
}

/**
 * The user a data route should act as.
 *
 * For an account that owns its workspace this is the session user unchanged.
 * For a team member the id is the owner's, because every estimate, card and
 * price row belongs to the owner; the name and address stay the member's so
 * the shell still greets the person signed in. A route that needs the role
 * reads `workspaceFor` or the `_app` loader, not another identity field.
 */
export function requireUser(
  context: Readonly<RouterContextProvider>,
): Session["user"] {
  const session = context.get(authContext);

  if (!session) {
    throw new Error(
      "requireUser requires the _app auth middleware to run first",
    );
  }

  const workspace: Workspace =
    context.get(workspaceContext) ?? ownerWorkspace(session.user.id);

  return workspace.ownerId === session.user.id
    ? session.user
    : { ...session.user, id: workspace.ownerId };
}

/**
 * The guest-only guard for the `_auth` layout. Signed-in visitors have no
 * business on `/login` or `/signup`, so send them to the dashboard.
 *
 * The signed-in case is the thrown redirect; a guest simply returns, so the
 * signature states the one outcome a caller can observe.
 */
export async function requireGuest(request: Request): Promise<void> {
  const phase = phaseOf(await getSession(request));

  if (phase.phase === "guest") {
    logPhase("session", phase.phase, "guest_guard", phase.phase, "applied");
    return;
  }

  logPhase(
    "session",
    phase.phase,
    "guest_guard",
    phase.phase,
    "rejected",
    "already_signed_in",
  );
  throw redirect(SIGNED_IN_PATH);
}
