"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/toast";

/** Attach (or replace) an announcement's file: image or PDF, up to 5 MB. Public only while the announcement is. */
export function AnnouncementAttach({ endpoint, announcementId, has }: { endpoint: string; announcementId: string; has: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <label className="inline-flex cursor-pointer items-center rounded-lg px-2 py-1 text-small font-semibold underline underline-offset-4">
      {busy ? "Uploading…" : has ? "Replace attachment" : "Attach file"}
      <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        setBusy(true);
        const fd = new FormData(); fd.set("file", f); fd.set("announcementId", announcementId);
        const res = await fetch(endpoint, { method: "POST", body: fd }).catch(() => null);
        const j = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : { error: "Network error." };
        setBusy(false); e.target.value = "";
        if (!res?.ok) { toast.error("Not uploaded", j.error ?? ""); return; }
        toast.success("Attached"); router.refresh();
      }} />
    </label>
  );
}
