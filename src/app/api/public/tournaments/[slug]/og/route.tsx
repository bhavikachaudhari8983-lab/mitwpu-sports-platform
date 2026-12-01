import { ImageResponse } from "next/og";
import { resolveTournament, tournamentStatus } from "@/lib/public-portal";
import { fromLegacyStatus } from "@/lib/tournament-lifecycle";

const size = { width: 1200, height: 630 };

const fmt = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * Share preview (WhatsApp, LinkedIn, …). Only for tournaments everyone may see; anything else gets a plain branded
 * card with no tournament details, so a private tournament's name never leaks through a link preview.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const r = await resolveTournament((await params).slug, null);
  const t = r && "access" in r && r.access.indexable ? r.access.t : null;
  const status = t ? tournamentStatus(fromLegacyStatus(t.status, t.registrationClosesAt), 0).label : null;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 64, background: "linear-gradient(135deg,#0b1f4a 0%,#13306b 60%,#1d4ed8 100%)", color: "white", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 30, letterSpacing: 2, color: "#d9f99d" }}>MIT-WPU SPORTS &amp; GYMKHANA</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: t && t.name.length > 40 ? 64 : 80, fontWeight: 800, lineHeight: 1.05 }}>{t ? t.name : "Tournaments"}</div>
          {t && <div style={{ display: "flex", marginTop: 20, fontSize: 34, color: "#cbd5e1" }}>{[t.startDate ? `${fmt(t.startDate)}${t.endDate && t.endDate !== t.startDate ? ` – ${fmt(t.endDate)}` : ""}` : null, t.hostInstitution].filter(Boolean).join(" · ")}</div>}
        </div>
        <div style={{ display: "flex", fontSize: 30 }}>{status ? `● ${status} · Schedule, live scores and results` : "Schedules, live scores and results"}</div>
      </div>
    ),
    { ...size, headers: { "Cache-Control": t ? "public, max-age=600" : "public, max-age=60" } },
  );
}
