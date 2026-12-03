import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import type { FetcherWithComponents } from "react-router";

type ActionOutcome = { ok?: string; error?: string } | undefined;

// React detaches refs before passive effect cleanup, so a flush that reads the
// form on unmount has to run as a layout effect. The server has no DOM and
// warns about useLayoutEffect, hence the swap.
const useBrowserLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

/** What the unload decision needs: an edit the server has not confirmed. */
export type AutosaveUnloadState = {
  dirty: boolean;
  pending: boolean;
  inFlight: boolean;
  version: number;
  submittedVersion: number;
  flushedVersion: number;
};

/**
 * Whether leaving the page must send one last copy of the form. A version the
 * browser already handed to the beacon is never sent twice, but an in-flight
 * fetch is not a guarantee: a navigation aborts it, so the beacon must carry
 * the same values as a safety net. The writes are idempotent updates.
 */
export function shouldFlushOnUnload({
  dirty,
  pending,
  inFlight,
  version,
  flushedVersion,
}: AutosaveUnloadState): boolean {
  if (flushedVersion >= version) return false;
  // A navigation can abort the in-flight fetch before the server applies it.
  // Send the same values once more through the beacon; save actions are
  // idempotent updates, so the duplicate costs one small request.
  if (inFlight) return true;

  return dirty || pending;
}

export type Autosave = {
  /** Attach to the <form> the inputs live in. */
  formRef: RefObject<HTMLFormElement | null>;
  /** True after a change until the server confirms the current values. */
  dirtyRef: MutableRefObject<boolean>;
  /** A debounce timer is running. */
  pending: boolean;
  /** A timer is running, a request is in flight, or a save is queued. */
  saving: boolean;
  /** Call from onChange: marks the form dirty and schedules a save. */
  schedule: () => void;
  /** Call from onBlur: saves immediately when there is something to save. */
  submitNow: () => void;
  /** Mark a change without scheduling, for a control that submits itself. */
  markDirty: () => void;
};

/**
 * Debounced autosave for one form and one fetcher. The form stays a real
 * <form method="post">, so the same markup still saves without JavaScript;
 * with JavaScript the hook submits it through the fetcher instead of navigating.
 *
 * Only one request per form is in flight. A change made while the previous
 * request is still running is queued and submitted with the latest field
 * values once it settles, so a slow response cannot overwrite a newer edit.
 *
 * A failed save keeps the form dirty, so the next blur retries with exactly
 * what is still typed in the fields.
 */
export function useAutosave(
  fetcher: FetcherWithComponents<ActionOutcome>,
  delay = 500,
): Autosave {
  const formRef = useRef<HTMLFormElement | null>(null);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetcherRef = useRef(fetcher);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  // The form can change while its previous request is still running. A
  // response may only clear "dirty" when nothing changed since that request
  // left, otherwise a blur-driven save of the first field would mark the
  // second field clean before it was ever sent.
  const versionRef = useRef(0);
  const submittedVersionRef = useRef(0);
  const flushedVersionRef = useRef(0);
  const [pending, setPending] = useState(false);
  const [queued, setQueued] = useState(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const submit = useCallback(() => {
    const form = formRef.current;

    if (!form) return;

    if (inFlightRef.current) {
      queuedRef.current = true;
      setQueued(true);
      return;
    }

    inFlightRef.current = true;
    submittedVersionRef.current = versionRef.current;
    queuedRef.current = false;
    setQueued(false);
    fetcherRef.current.submit(form, { method: "post" });
  }, []);

  const submitNow = useCallback(() => {
    clearTimer();
    setPending(false);
    submit();
  }, [clearTimer, submit]);

  const schedule = useCallback(() => {
    dirtyRef.current = true;
    versionRef.current += 1;
    clearTimer();
    setPending(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setPending(false);
      submit();
    }, delay);
  }, [clearTimer, delay, submit]);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    versionRef.current += 1;
  }, []);

  /**
   * Best-effort last write when the page is leaving. The fetcher may be
   * aborted with the document, so the current form goes out as a beacon
   * instead. A version already sent this way is not sent again.
   */
  const flush = useCallback(() => {
    const hadTimer = timerRef.current !== null;

    clearTimer();

    const form = formRef.current;

    if (!form) return;

    const version = versionRef.current;

    if (
      !shouldFlushOnUnload({
        dirty: dirtyRef.current,
        pending: hadTimer,
        inFlight: inFlightRef.current,
        version,
        submittedVersion: submittedVersionRef.current,
        flushedVersion: flushedVersionRef.current,
      })
    ) {
      return;
    }

    flushedVersionRef.current = version;
    const body = new FormData(form);

    if (
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function" &&
      navigator.sendBeacon(form.action, body)
    ) {
      return;
    }

    void fetch(form.action, {
      method: "POST",
      body,
      keepalive: true,
    });
  }, [clearTimer]);

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  // The fetcher can go from idle to idle without a render in between, so the
  // queue is drained on every idle render rather than only on an observed
  // busy -> idle transition. The data dependency makes the render that
  // delivers the response drain the queue too.
  useEffect(() => {
    if (fetcher.state !== "idle") {
      inFlightRef.current = true;
      return;
    }

    inFlightRef.current = false;

    if (queuedRef.current) {
      queuedRef.current = false;
      setQueued(false);
      submit();
    }
  }, [
    fetcher.state,
    // The response can land without a state render the hook observes; the
    // data object is the trigger that drains the queue.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    fetcher.data,
    submit,
  ]);

  useEffect(() => {
    const hide = () => flush();
    const visibility = () => {
      if (document.visibilityState === "hidden") flush();
    };

    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);

    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [flush]);

  // Layout cleanup still has the form element attached: client-side navigation
  // never fires pagehide, so this is the path that keeps the pending edit.
  useBrowserLayoutEffect(
    () => () => {
      flush();
      clearTimer();
    },
    [clearTimer, flush],
  );

  useEffect(() => {
    if (queuedRef.current || inFlightRef.current) return;

    if (
      fetcher.state === "idle" &&
      fetcher.data &&
      !fetcher.data.error &&
      versionRef.current === submittedVersionRef.current
    ) {
      dirtyRef.current = false;
    }
  }, [fetcher.state, fetcher.data]);

  return {
    formRef,
    dirtyRef,
    pending,
    saving: pending || queued || fetcher.state !== "idle",
    schedule,
    submitNow,
    markDirty,
  };
}
