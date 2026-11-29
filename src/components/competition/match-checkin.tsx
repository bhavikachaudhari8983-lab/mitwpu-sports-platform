"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/client-api";
import { cn } from "@/lib/utils";

export type RosterPerson = { type: "STUDENT" | "OFFICIAL"; id: string; name: string; sub: string; status: string | null; by: string | null };
type Props = { matchId: string; sides: Array<{ label: string; people: RosterPerson[] }>; officials: RosterPerson[] };

const TONE: Record<string, string> = { PRESENT: "bg-success-bg text-success-fg", LATE: "bg-warning-bg text-warning-fg", NO_SHOW: "bg-danger-bg text-danger-fg", EXCUSED: "bg-info-bg text-info-fg" };

/** Match check-in: scan or type a Sports ID, or tick people manually. Eligibility is re-checked on the server. */
export function MatchCheckIn({ matchId, sides, officials }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function send(body: Record<string, unknown>, key: string) {
    let notes: string | null = null;
    if (body.status === "NO_SHOW" || body.status === "EXCUSED") {
      notes = window.prompt(body.status === "NO_SHOW" ? "Note for the no-show (e.g. not present at call time 10:05)" : "Why is the absence excused?");
      if (!notes) return;
    }
    setBusy(key);
    const r = await api(`/api/score/${matchId}/checkin`, { body: { ...body, notes } });
    setBusy(null);
    if (!r.ok) { toast.error("Not checked in", r.error); return; }
    toast.success("Recorded");
    router.refresh();
  }

  const row = (p: RosterPerson) => (
    <li key={`${p.type}-${p.id}`} className="flex flex-wrap items-center gap-2 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{p.name}</span>
        <span className="block truncate text-small text-muted">{p.sub}</span>
      </span>
      {p.status && <span className={cn("rounded-full px-2 py-0.5 text-small font-semibold", TONE[p.status])}>{p.status.replace("_", " ").toLowerCase()}{p.by ? ` · ${p.by}` : ""}</span>}
      <span className="flex gap-1">
        {(["PRESENT", "LATE", "NO_SHOW"] as const).map((s) => (
          <Button key={s} size="sm" variant={s === "PRESENT" ? "success" : "outline"} loading={busy === `${p.id}-${s}`} onClick={() => void send({ subjectType: p.type, subjectId: p.id, status: s, method: "MANUAL" }, `${p.id}-${s}`)}>
            {s === "PRESENT" ? "In" : s === "LATE" ? "Late" : "No-show"}
          </Button>
        ))}
      </span>
    </li>
  );

  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) void send({ subjectType: "STUDENT", sportsId: code.trim(), status: "PRESENT", method: "QR" }, "qr").then(() => setCode(""));
        }}
      >
        <Input aria-label="Scan or type Sports ID" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan QR / type Sports ID" className="min-w-48 flex-1 font-mono" autoComplete="off" />
        <Button type="submit" icon={<ScanLine className="size-4" aria-hidden />} loading={busy === "qr"}>Check in</Button>
      </form>
      <p className="text-small text-muted">The QR only identifies the athlete. The server re-checks that their profile is approved, their entry is active and they belong to this match. Compare the person with their ID card photo.</p>
      {sides.map((s) => (
        <section key={s.label}>
          <p className="font-semibold">{s.label}</p>
          <ul className="divide-y divide-border">{s.people.map(row)}</ul>
        </section>
      ))}
      {officials.length > 0 && (
        <section>
          <p className="font-semibold">Officials</p>
          <ul className="divide-y divide-border">{officials.map(row)}</ul>
        </section>
      )}
    </div>
  );
}
