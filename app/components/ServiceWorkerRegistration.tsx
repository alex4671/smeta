import { useEffect } from "react";

/**
 * Register the app-shell worker after the first paint. Dev keeps no worker so
 * a hot reload never serves a stale build from the cache.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if (!("serviceWorker" in navigator)) return;

    const registered = "smeta-sw-registered";
    const register = () => {
      if (sessionStorage.getItem(registered) === "1") return;

      // Let the first paint and the user's first edit win the main thread;
      // installation is useful a moment later, not before the page is usable.
      const start = () => {
        void navigator.serviceWorker
          .register("/sw.js")
          .then(() => sessionStorage.setItem(registered, "1"))
          .catch(() => {
            // Installation is a progressive enhancement; the editor still works.
          });
      };

      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(start, { timeout: 3_000 });
      } else {
        window.setTimeout(start, 1_500);
      }
    };

    if (document.readyState === "complete") {
      register();
      return;
    }

    window.addEventListener("load", register, { once: true });

    return () => {
      window.removeEventListener("load", register);
    };
  }, []);

  return null;
}
