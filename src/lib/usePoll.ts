"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Fetch JSON from `url` every `intervalMs`, pausing while the tab is hidden and
 * refetching immediately when it becomes visible again. Pass url=null to stop.
 */
export function usePoll<T>(url: string | null, intervalMs = 4000, initial?: T) {
  const [data, setData] = useState<T | undefined>(initial);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false); // the server says this resource no longer exists (404)
  const urlRef = useRef(url);
  urlRef.current = url;
  const inFlight = useRef(false);
  const again = useRef(false);

  const fetchOnce = useCallback(async () => {
    const u = urlRef.current;
    if (!u) return;
    try {
      const res = await fetch(u, { cache: "no-store" });
      if (res.status === 401) {
        window.location.reload(); // session expired — let the page redirect to the PIN screen
        return;
      }
      if (res.status === 404) {
        if (urlRef.current === u) {
          setGone(true);
          setError(null);
        }
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as T;
      if (urlRef.current === u) {
        setData(json);
        setError(null);
        setGone(false);
      }
    } catch {
      setError("Connection problem — retrying…");
    }
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        again.current = false;
        await fetchOnce();
      } while (again.current);
    } finally {
      inFlight.current = false;
    }
  }, [fetchOnce]);

  // Timer ticks and tab-visible events never queue behind a request that is still running.
  const tick = useCallback(() => {
    if (!inFlight.current) void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!url) return;
    refresh();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") tick();
    }, intervalMs);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url, intervalMs, refresh, tick]);

  return { data, error, gone, refresh };
}
