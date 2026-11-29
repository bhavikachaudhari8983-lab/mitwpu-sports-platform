// Venue laptop: upload everything recorded at the venue back to the main server. Safe to run again (no duplicates).
//   DATABASE_URL=file:./venue.db npx tsx --tsconfig tsconfig.json scripts/venue-push.ts venue-pack.json https://<main-server>
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/prisma";
import { collectVenueUpload, type VenuePack } from "../src/lib/venue";

async function main() {
  const [file, url] = process.argv.slice(2);
  if (!file || !url) throw new Error("Usage: venue-push.ts <venue-pack.json> <main server URL>");
  const pack = JSON.parse(readFileSync(file, "utf8")) as Pick<VenuePack, "uploadKey" | "tournament">;
  const upload = await collectVenueUpload(pack.tournament.id);
  const res = await fetch(`${url.replace(/\/$/, "")}/api/venue/push`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${pack.uploadKey}` }, body: JSON.stringify(upload) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Upload refused (${res.status}): ${body.error ?? "unknown error"}`);
  for (const r of body.report ?? []) console.log(`${r.matchId}: +${r.events} event(s), ${r.duplicates} already there, result ${r.result}${r.notes?.length ? ` — ${r.notes.join("; ")}` : ""}`);
  console.log(`Uploaded ${upload.matches.length} match(es).`);
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exitCode = 1; }).finally(() => prisma.$disconnect());
