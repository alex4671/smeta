# Reliability checklist

Read the diff, find the rows whose **trigger** matches, and answer only those
questions. Usually 3–10 rows apply. Each row exists because of a real failure
mode, not because it sounds prudent.

| Trigger in the diff                                  | Ask                                                                                                       | Why                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| New or changed `loader`/`action`                     | Does every expected failure throw a `Response` with the right status, and does the boundary still render? | A thrown plain `Error` becomes a 500 and loses the status the client needs.               |
| New route file under `app/routes/`                   | Does an unknown path still 404, and does the new route have a title and description?                      | Unmatched routes fall through to the root boundary; a missing `meta` ships a blank title. |
| New data read in a component                         | Is it in `loader` rather than `useEffect`?                                                                | SSR cannot see `useEffect` data; the first paint is empty and hydration can mismatch.     |
| Changed `app/root.tsx` or providers                  | Does the page hydrate with zero console errors, and is `ColorSchemeScript` still in `<head>`?             | Provider/theme drift causes hydration mismatches and a flash of the wrong colour scheme.  |
| New `VITE_` env var, or `process.env` in client code | Is anything secret now in the bundle?                                                                     | `VITE_` values are public; server-only env reads must stay in loader/action modules.      |
| Changed error boundary or `app/lib/utils/errors.ts`  | Do the property tests still pass, and is `stack` still dev-only?                                          | Regressions here leak internals or blank the page.                                        |
| New form or mutation                                 | Does the action redirect or revalidate, and is it reachable without JavaScript?                           | Client-only paths break SSR and the back button.                                          |
| Route params or search params added                  | Are invalid values handled as 400/404 rather than a crash?                                                | User-controlled input reaches the loader before anything validates it.                    |
| New dependency                                       | Is it server-only or client-only, and did bundle size move?                                               | A server package imported into a component ships to the browser or fails the build.       |
| Changed `package.json` scripts or CI                 | Does `bun run verify` still run the full suite, and does the gate still get a stamp?                      | Silent script drift turns the gate into decoration.                                       |
| Any change                                           | Did the agent modify `tests/`, `REVIEW.md` or the gate to pass?                                           | A change must not be able to edit the check that judges it.                               |
