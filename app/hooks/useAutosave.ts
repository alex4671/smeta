import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import type { FetcherWithComponents } from "react-router";

type ActionOutcome = { ok?: string; error?: string } | undefined;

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
  const previousStateRef = useRef(fetcher.state);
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
      setQueued(true);
      return;
    }

    inFlightRef.current = true;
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
  }, []);

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    const wasBusy = previousStateRef.current !== "idle";
    previousStateRef.current = fetcher.state;

    if (fetcher.state !== "idle") {
      inFlightRef.current = true;
      return;
    }

    // A real transition, not the idle render that follows a submit call.
    if (wasBusy) inFlightRef.current = false;

    if (queued) {
      // Handing the queue to the next request is the one state change this
      // effect must make; the value is derived from the fetcher's transition.
      // oxlint-disable-next-line react/set-state-in-effect
      setQueued(false);
      submit();
    }
  }, [fetcher.state, queued, submit]);

  useEffect(() => clearTimer, [clearTimer]);

  useEffect(() => {
    if (queued) return;

    if (fetcher.state === "idle" && fetcher.data && !fetcher.data.error) {
      dirtyRef.current = false;
    }
  }, [fetcher.state, fetcher.data, queued]);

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
