import { useCallback, useEffect, useRef, useState } from "react";

interface LoadState<T> {
  key: string;
  data?: T;
  error?: string;
}

/**
 * Load data for a key; reload() fetches again. Previous data stays visible
 * while a new request is in flight.
 */
export function useLoad<T>(key: string, fn: () => Promise<T>) {
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<LoadState<T> | null>(null);
  const requestKey = `${key}#${tick}`;

  useEffect(() => {
    let alive = true;
    fnRef.current().then(
      (data) => alive && setState({ key: requestKey, data }),
      (error: unknown) => alive && setState({ key: requestKey, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      alive = false;
    };
  }, [requestKey]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state?.data, error: state?.error, loading: state?.key !== requestKey, reload };
}

/** Run an action with busy and error state; calls onDone after success. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>, success?: string, onDone?: () => void) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
      onDone?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, notice, run, clear: () => (setError(null), setNotice(null)) };
}
