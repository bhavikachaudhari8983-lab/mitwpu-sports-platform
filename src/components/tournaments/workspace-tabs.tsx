"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type WorkspaceTab = { href: string; label: string; exact?: boolean; count?: number | null };

/**
 * Section tabs of one tournament's workspace. Only the sections the viewer may open are passed in (decided on the
 * server); the tab for the current section is marked for sighted and screen-reader users alike. Scrolls sideways on
 * a phone instead of wrapping into several rows.
 */
export function WorkspaceTabs({ tabs }: { tabs: WorkspaceTab[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Tournament sections" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-border">
        {tabs.map((t) => {
          const active = t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex min-h-11 items-center gap-1.5 border-b-2 px-2.5 text-small font-semibold whitespace-nowrap transition-colors",
                  active ? "border-accent text-fg" : "border-transparent text-muted hover:border-border-strong hover:text-fg",
                )}
              >
                {t.label}
                {t.count ? <span className="rounded-full bg-warning-bg px-1.5 text-xs font-bold text-warning-fg tabular-nums" aria-label={`${t.count} waiting`}>{t.count}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
