"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { signOut } from "next-auth/react";
import {
  BookOpen, Building2, CalendarRange, ClipboardCheck, ExternalLink, Flag, HeartPulse, KeyRound, LayoutDashboard, ListTodo, LogOut, MapPin, Medal,
  Megaphone, Menu, PanelLeftClose, PanelLeftOpen, Radio, ScanLine, ScrollText, Settings, ShieldCheck, Trophy, UserCog, Users, X,
} from "lucide-react";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";
import { ROLE_LABEL, type StaffRole } from "@/lib/constants";
import type { NavIcon, NavSection } from "@/lib/staff-nav";
import { cn } from "@/lib/utils";

const ICON: Record<NavIcon, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard, work: ListTodo, trophy: Trophy, check: ClipboardCheck, calendar: CalendarRange, radio: Radio, users: Users, shield: ShieldCheck,
  scan: ScanLine, medal: Medal, map: MapPin, building: Building2, book: BookOpen, megaphone: Megaphone, usercog: UserCog, scroll: ScrollText, settings: Settings,
  key: KeyRound, heart: HeartPulse, flag: Flag,
};
const COLLAPSE_KEY = "srp-sidebar-collapsed";

/**
 * Staff layout: a grouped sidebar (sections built on the server from the person's role and tournament assignments),
 * collapsible on desktop and a focus-managed drawer on phones. The most specific matching item is marked current.
 */
export function StaffShell({ user, sections, children }: { user: { name: string; role: StaffRole }; sections: NavSection[]; children: ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    try { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1"); } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  // Drawer: focus inside while open, Escape closes, the page behind doesn't scroll; focus returns to the menu button.
  useEffect(() => {
    if (!mobileOpen) return;
    const opener = openRef.current;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMobileOpen(false); };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; opener?.focus(); };
  }, [mobileOpen]);

  function toggleCollapsed() {
    setCollapsed((c) => {
      try { localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1"); } catch { /* ignore */ }
      return !c;
    });
  }

  // The current item is the longest href that matches the path (so a tournament link wins over "My tournaments").
  const all = sections.flatMap((s) => s.items);
  const matches = all.filter((i) => (i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`)));
  const current = matches.sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const nav = (isCollapsed: boolean) => (
    <div className="space-y-5">
      {sections.map((s, si) => (
        <div key={si}>
          {s.title && (isCollapsed ? <hr className="mx-3 mb-2 border-border" /> : <p className="eyebrow mb-1 px-3 text-[0.68rem] text-muted">{s.title}</p>)}
          <ul className="space-y-0.5">
            {s.items.map(({ href, label, icon, badge }) => {
              const Icon = ICON[icon];
              const active = current === href;
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    title={isCollapsed ? label : undefined}
                    className={cn(
                      "relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-[0.9375rem] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg",
                      active && "bg-tint/60 font-semibold text-fg before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-accent",
                      isCollapsed && "justify-center px-0",
                    )}
                  >
                    <Icon className={cn("size-[1.15rem] shrink-0", active && "text-tint-fg")} aria-hidden />
                    <span className={cn("min-w-0 flex-1 truncate", isCollapsed && "sr-only")}>{label}</span>
                    {!!badge && (
                      <span className={cn("rounded-full bg-accent px-1.5 text-xs font-bold text-accent-fg tabular-nums", isCollapsed && "absolute top-0.5 right-1.5")}>
                        {badge > 99 ? "99+" : badge}<span className="sr-only"> waiting</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  const userBlock = (isCollapsed: boolean, onToggle?: () => void) => (
    <div className="space-y-2 border-t border-border pt-3">
      {!isCollapsed && (
        <div className="flex items-center gap-3 px-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-small font-bold text-primary-fg" aria-hidden>{user.name.replace(/\(.*?\)/g, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>
          <div className="min-w-0 text-small">
            <p className="truncate font-semibold text-fg">{user.name}</p>
            <p className="truncate text-muted">{ROLE_LABEL[user.role]}</p>
          </div>
        </div>
      )}
      <div className={cn("flex items-center gap-1", isCollapsed && "flex-col")}>
        <ThemeToggle className="size-10 shrink-0 text-muted hover:text-fg" />
        {onToggle && (
          <button type="button" onClick={onToggle} aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!isCollapsed} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
            {isCollapsed ? <PanelLeftOpen className="size-5" aria-hidden /> : <PanelLeftClose className="size-5" aria-hidden />}
          </button>
        )}
        <Link href="/" title="Public site" aria-label="Public site" className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"><ExternalLink className="size-5" aria-hidden /></Link>
        <button type="button" onClick={() => signOut({ callbackUrl: "/staff/login" })} className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-2 whitespace-nowrap text-muted hover:bg-surface-2 hover:text-fg">
          <LogOut className="size-5" aria-hidden />
          <span className={cn(isCollapsed && "sr-only")}>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:flex">
      {/* Phone / tablet top bar */}
      <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-2 border-b border-border bg-surface/95 px-3 text-fg backdrop-blur print:hidden lg:hidden">
        <button ref={openRef} type="button" onClick={() => setMobileOpen(true)} aria-label="Open navigation" aria-expanded={mobileOpen} aria-controls="staff-drawer" className="grid size-11 place-items-center rounded-lg hover:bg-surface-2">
          <Menu className="size-6" aria-hidden />
        </button>
        <Logo href="/" stacked />
        <ThemeToggle className="text-fg hover:bg-surface-2" />
      </header>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Staff navigation" id="staff-drawer">
          <button type="button" aria-label="Close navigation" tabIndex={-1} className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-80 max-w-[86vw] flex-col gap-4 bg-surface p-3 text-fg shadow-2xl">
            <div className="flex items-center justify-between pl-1">
              <Logo stacked />
              <button ref={closeRef} type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation" className="grid size-11 place-items-center rounded-lg hover:bg-surface-2">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <nav aria-label="Staff" className="flex-1 overflow-y-auto">{nav(false)}</nav>
            {userBlock(false)}
          </div>
        </div>
      )}

      <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col gap-4 border-r border-border bg-surface p-3 text-fg transition-[width] duration-200 lg:flex print:hidden", collapsed ? "w-[4.75rem]" : "w-[17.5rem]")}>
        <div className={cn("flex items-center", collapsed ? "justify-center" : "pl-1")}>
          {collapsed ? <Link href="/" aria-label="Public site home" className="grid size-11 place-items-center"><span className="font-heading text-lg font-black text-primary">SG</span></Link> : <Logo stacked />}
        </div>
        <nav aria-label="Staff" className="-mx-1 flex-1 overflow-y-auto px-1">{nav(collapsed)}</nav>
        {userBlock(collapsed, toggleCollapsed)}
      </aside>

      <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-6 lg:px-10 lg:py-8 print:p-0">
        <div className="mx-auto max-w-7xl">{children}</div>
      </main>
    </div>
  );
}
