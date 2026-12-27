import { useEffect, useState } from "react";

export type Poll<T> = {
  data: T | null;
  /** When `data` arrived, by this device's clock. */
  receivedAt: number | null;
  /** Set when the latest request failed. `data` is then the last good answer. */
  error: string | null;
  retry: () => void;
};

const NO_ANSWER = "The dashboard's server isn't answering.";
const REQUEST_TIMEOUT = 15_000;

const load = async <T>(url: string, signal: AbortSignal): Promise<T> => {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]) }).catch(() => null);
  const body: (T & { error?: string }) | null | undefined = await response?.json().catch(() => null);
  if (response?.ok && body) return body;
  throw new Error(body?.error ?? NO_ANSWER);
};

/** Fetches `url` now and every `interval` ms, one request at a time, pausing while the tab is hidden. */
export const usePoll = <T>(url: string, interval: number): Poll<T> => {
  const [state, setState] = useState<Omit<Poll<T>, "retry">>({ data: null, receivedAt: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;

    const run = async () => {
      if (busy || document.hidden) return;
      busy = true;
      clearTimeout(timer);
      try {
        const data = await load<T>(url, controller.signal);
        if (!controller.signal.aborted) setState({ data, receivedAt: Date.now(), error: null });
      } catch (error) {
        if (!controller.signal.aborted) setState((last) => ({ ...last, error: error instanceof Error ? error.message : NO_ANSWER }));
      }
      busy = false;
      if (!controller.signal.aborted) timer = setTimeout(run, interval);
    };

    void run();
    document.addEventListener("visibilitychange", run);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [url, interval, attempt]);

  return { ...state, retry: () => setAttempt((count) => count + 1) };
};
