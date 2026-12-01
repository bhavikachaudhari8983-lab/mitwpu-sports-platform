"use client";

import { useEffect, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";

/**
 * Filters for a management list. On a phone they fold away behind one "Filters" button (open when any filter is
 * active) so the list itself is on screen; on wider screens they open by themselves. Plain <details>, so the form keeps
 * working without JavaScript.
 */
export function FilterPanel({ active = 0, children, label = "Filters" }: { active?: number; children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(active > 0);
  useEffect(() => { if (window.matchMedia("(min-width: 640px)").matches) setOpen(true); }, []);
  return (
    <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} className="group rounded-xl border border-border bg-surface">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-small font-semibold [&::-webkit-details-marker]:hidden">
        <SlidersHorizontal className="size-4" aria-hidden />{label}
        {active > 0 && <span className="rounded-full bg-accent px-1.5 text-xs font-bold text-accent-fg">{active} active</span>}
        <span className="ml-auto text-muted group-open:hidden">Show</span><span className="ml-auto hidden text-muted group-open:inline">Hide</span>
      </summary>
      <div className="border-t border-border [&>form]:rounded-none [&>form]:border-0">{children}</div>
    </details>
  );
}
