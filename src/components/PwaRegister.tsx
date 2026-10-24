"use client";

import { useEffect } from "react";

/**
 * Registers the service worker (public/sw.js) on the live site, so the app can be installed and opens faster.
 * Not in development (cached files would hide code changes), unless NEXT_PUBLIC_ENABLE_SW=1 (used by the tests).
 */
export function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_ENABLE_SW !== "1") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // The app works without it; a failed registration only means no install prompt / offline page.
    });
  }, []);
  return null;
}
