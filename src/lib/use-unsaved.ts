"use client";

import { useEffect, useId } from "react";

// Forms with unsaved changes register here; one listener asks once before the page is left, however many forms are
// dirty. Covers closing / reloading the tab (beforeunload) and in-app link clicks (which beforeunload doesn't see).
const dirtySources = new Set<string>();
let installed = false;
const MESSAGE = "You have unsaved changes. Leave this page without saving them?";

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("beforeunload", (e) => {
    if (!dirtySources.size) return;
    e.preventDefault();
    e.returnValue = "";
  });
  document.addEventListener("click", (e) => {
    if (!dirtySources.size || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
    if (!window.confirm(MESSAGE)) { e.preventDefault(); e.stopPropagation(); }
    else dirtySources.clear();
  }, true);
}

/** Warn before leaving the page while `dirty` is true. */
export function useUnsavedChanges(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    install();
    if (dirty) dirtySources.add(id); else dirtySources.delete(id);
    return () => { dirtySources.delete(id); };
  }, [dirty, id]);
}
