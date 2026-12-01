import Link from "next/link";
import { Eye, Radio } from "lucide-react";
import type { PortalContext } from "@/lib/portal-page";
import { scopeLabel } from "@/lib/public-portal";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const TABS = [
  { path: "", label: "Overview" }, { path: "/schedule", label: "Schedule" }, { path: "/fixtures", label: "Fixtures & brackets" }, { path: "/live", label: "Live" },
  { path: "/results", label: "Results" }, { path: "/standings", label: "Standings" }, { path: "/teams", label: "Teams" }, { path: "/announcements", label: "Announcements" }, { path: "/venues", label: "Venues" },
] as const;
const dates = (a: string | null, b: string | null) => (!a ? "Dates to be announced" : b && b !== a ? `${fmt(a)} – ${fmt(b)}` : fmt(a));
const fmt = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Tournament header, status and section navigation shared by every public tournament page. */
export function PortalShell({ ctx, active, children }: { ctx: PortalContext; active: string; children: React.ReactNode }) {
  const { t } = ctx;
  return (
    <>
      {ctx.preview && <p role="status" className="flex items-center justify-center gap-2 bg-warning-bg px-4 py-2 text-small font-semibold text-warning-fg"><Eye className="size-4" aria-hidden /> Preview — this page isn&apos;t public ({t.visibility.toLowerCase()} · {ctx.stage.toLowerCase().replace(/_/g, " ")}). Only staff can see it.</p>}
      <section className="stage relative isolate overflow-hidden">
        {t.bannerKey && (
          // eslint-disable-next-line @next/next/no-img-element -- permission-checked image route
          <img src={`/api/tournament-image/${t.id}?kind=banner`} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover opacity-25" />
        )}
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
          <nav aria-label="Breadcrumb" className="text-small text-stage-muted"><Link href="/tournaments" className="underline-offset-4 hover:underline">Tournaments</Link> <span aria-hidden>/</span> <span>{t.shortName ?? t.name}</span></nav>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            {t.logoKey && (
              // eslint-disable-next-line @next/next/no-img-element -- permission-checked image route
              <img src={`/api/tournament-image/${t.id}?kind=logo`} alt={`${t.name} logo`} className="size-16 shrink-0 rounded-xl border border-white/20 bg-white object-contain p-1 sm:size-20" />
            )}
            <div className="min-w-0 flex-1">
              <h1 className="display text-[clamp(1.8rem,5vw,3.2rem)] text-stage-fg" style={{ textTransform: "none" }}>{t.name}</h1>
              <p className="mt-1 text-stage-muted">{dates(t.startDate, t.endDate)} · {scopeLabel(t.scope)}{t.hostInstitutionRef?.officialName || t.hostInstitution ? ` · Hosted by ${t.hostInstitutionRef?.officialName ?? t.hostInstitution}` : ""}</p>
            </div>
            <Badge tone={ctx.status.tone} icon={ctx.status.key === "LIVE" ? <Radio className="size-3.5" aria-hidden /> : undefined}>{ctx.status.label}{ctx.live ? ` · ${ctx.live} live` : ""}</Badge>
          </div>
        </div>
      </section>
      <nav aria-label="Tournament sections" className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 sm:px-4">
          {TABS.map((tab) => (
            <li key={tab.path}><Link href={`${ctx.base}${tab.path}${ctx.q}`} aria-current={active === tab.path ? "page" : undefined} className={cn("flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-small font-semibold", active === tab.path ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg")}>{tab.label}{tab.path === "/live" && ctx.live ? <span className="ml-1.5 inline-block size-2 animate-pulse rounded-full bg-danger" aria-label="matches live" /> : null}</Link></li>
          ))}
        </ul>
      </nav>
      <div className="mx-auto max-w-6xl px-4 py-6 pb-24 sm:px-6 sm:py-8">{children}</div>
    </>
  );
}
