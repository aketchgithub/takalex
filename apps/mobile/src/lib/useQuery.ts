// Runs load() whenever key changes (or on retry) and keeps the last result
// on screen while a new request runs, so a live dashboard refreshes without
// flashing "Loading…". loading is true until the request for the current
// key has finished; error is set when it failed (the last data stays).

import { useEffect, useState } from "react";

export type Query<T> = { data: T | null; error: string | null; loading: boolean; retry: () => void };

export function useQuery<T>(load: () => Promise<T>, key: string): Query<T> {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${key}#${attempt}`;
  const [result, setResult] = useState<{ key: string | null; data: T | null; error: string | null }>({
    key: null,
    data: null,
    error: null,
  });

  useEffect(() => {
    let active = true;
    load()
      .then((data) => {
        if (active) setResult({ key: requestKey, data, error: null });
      })
      .catch((error: unknown) => {
        if (active) {
          setResult((previous) => ({
            key: requestKey,
            data: previous.data,
            error: error instanceof Error ? error.message : "Could not load.",
          }));
        }
      });
    return () => {
      active = false;
    };
    // load is rebuilt each render; requestKey says when the request changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  return {
    data: result.data,
    error: result.key === requestKey ? result.error : null,
    loading: result.key !== requestKey,
    retry: () => setAttempt((n) => n + 1),
  };
}
