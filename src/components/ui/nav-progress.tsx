"use client";

import { useEffect, useState } from "react";

/**
 * A thin bar at the top of the window from an in-app link click until the new page is on screen, so a click on a
 * slow page never looks like it did nothing. (Route-group loading.tsx files are avoided: in Next 15.5 they made
 * same-page filter navigations hang.) Announced politely to screen readers.
 */
export function NavProgress() {
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let target = "", poll: ReturnType<typeof setInterval> | undefined, giveUp: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { setLoading(false); clearInterval(poll); clearTimeout(giveUp); };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/") || url.href.split("#")[0] === location.href.split("#")[0]) return;
      target = url.pathname + url.search;
      setLoading(true);
      clearInterval(poll); clearTimeout(giveUp);
      poll = setInterval(() => { if (location.pathname + location.search === target) stop(); }, 100);
      giveUp = setTimeout(stop, 15_000);
    };
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", stop);
    return () => { document.removeEventListener("click", onClick); window.removeEventListener("popstate", stop); stop(); };
  }, []);
  return (
    <div aria-hidden={!loading} className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-[3px] overflow-hidden">
      {loading && <div className="h-full w-1/3 animate-[navprogress_1.1s_ease-in-out_infinite] rounded-r-full bg-accent" />}
      <span role="status" aria-live="polite" className="sr-only">{loading ? "Loading page…" : ""}</span>
    </div>
  );
}
