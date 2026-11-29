"use client";

import { useEffect } from "react";

/** Registers the scoring service worker, so the scorer page and its code load even with no network. */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      /* offline reload unavailable; scoring still saves on the phone */
    });
  }, []);
  return null;
}
