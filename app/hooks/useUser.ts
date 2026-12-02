import { unstable_useRoute as useRoute } from "react-router";

/**
 * The signed-in user from the `_app` layout's loader. The route id is checked
 * against the registered routes, and the loader data is typed from `_app`.
 * Throwing beats returning `null`: a component under `_app` cannot render
 * without a user, and a missing value means it was mounted outside the gated
 * area.
 */
export function useUser() {
  const route = useRoute("routes/_app");

  if (!route?.loaderData) {
    throw new Error("useUser must be used inside a signed-in layout");
  }

  return route.loaderData;
}
