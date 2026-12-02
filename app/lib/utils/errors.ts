import { isRouteErrorResponse } from "react-router";

export type ErrorDetails = {
  message: string;
  details: string;
  stack?: string;
};

const FALLBACK = "Произошла непредвиденная ошибка.";

/**
 * Pure translation from whatever React Router hands an ErrorBoundary into the
 * three strings the boundary renders. Kept out of the component so it can be
 * property-tested without rendering Mantine.
 */
export function getErrorDetails(
  error: unknown,
  { dev = false }: { dev?: boolean } = {},
): ErrorDetails {
  if (isRouteErrorResponse(error)) {
    // Page-level 404s match app/routes/$.tsx and never reach this boundary.
    // This branch covers requests that match no route at all, such as data
    // requests for a URL that no longer exists.
    if (error.status === 404) {
      return {
        message: "404",
        details: "Запрошенная страница не найдена.",
      };
    }
    return { message: "Ошибка", details: error.statusText || FALLBACK };
  }

  if (dev && error instanceof Error) {
    return { message: "Ой!", details: error.message, stack: error.stack };
  }

  return { message: "Ой!", details: FALLBACK };
}
