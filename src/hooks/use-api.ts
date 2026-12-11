"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "@/lib/api";

export interface ApiState<T> {
  data: T | undefined;
  error: ApiError | Error | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (d: T) => void;
}

interface Entry<T> {
  key: string | null;
  data?: T;
  error: ApiError | Error | null;
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** Loads a GET endpoint; `path = null` skips loading. Re-fetches when the path changes. */
export function useApi<T>(path: string | null, opts: { pollMs?: number } = {}): ApiState<T> {
  const [entry, setEntry] = useState<Entry<T>>({ key: null, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) return;
    const ac = new AbortController();
    api<T>(path, { signal: ac.signal }).then(
      (data) => setEntry({ key: path, data, error: null }),
      (error: Error) => {
        if (!isAbort(error))
          setEntry((s) => ({ key: path, data: s.key === path ? s.data : undefined, error }));
      },
    );
    return () => ac.abort();
  }, [path, tick]);

  useEffect(() => {
    if (!opts.pollMs || !path) return;
    const t = setInterval(() => setTick((n) => n + 1), opts.pollMs);
    return () => clearInterval(t);
  }, [opts.pollMs, path]);

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const data = await api<T>(path);
      setEntry({ key: path, data, error: null });
    } catch (error) {
      setEntry((s) => ({ ...s, key: path, error: error as Error }));
    }
  }, [path]);

  const setData = useCallback((data: T) => setEntry({ key: path, data, error: null }), [path]);
  const current = entry.key === path;
  return {
    data: current ? entry.data : undefined,
    error: current ? entry.error : null,
    loading: path !== null && (!current || (entry.data === undefined && entry.error === null)),
    reload,
    setData,
  };
}

/** Runs a mutation with pending/error state. */
export function useMutation<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setPending(true);
      setError(null);
      try {
        return await fn(...args);
      } catch (e) {
        setError(e as Error);
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error, setError };
}
