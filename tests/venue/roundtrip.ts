// Venue mode round trip, step by step (each step runs against the database in DATABASE_URL):
//   export <out.json>           (main DB)  writes a venue pack for the first tournament with a playable match
//   score  <pack.json>          (venue DB) scores one match to a finish, submits and confirms it, checks in a player
//   check  <pack.json> <expect> (main DB)  prints the match's status/result and event count; compares with <expect>
import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/lib/prisma";
import { exportVenuePack, type VenuePack } from "../../src/lib/venue";
import { confirmResult, stateOf, submitResult, syncScoreEvents } from "../../src/lib/live-scoring";
import { controlsFor, rulesFor } from "../../src/lib/sport-rules";
import { checkIn } from "../../src/lib/attendance";

const [step, file, expect] = process.argv.slice(2);
async function main() {
  if (step === "export") {
    const admin = await prisma.staffUser.findFirstOrThrow({ where: { role: "SUPER_ADMIN" } });
    const m = await prisma.match.findFirstOrThrow({ where: { status: "SCHEDULED", bye: false, OR: [{ homeStudentId: { not: null }, awayStudentId: { not: null } }, { homeTeamId: { not: null }, awayTeamId: { not: null } }], event: { tournamentId: { not: null }, resultsFinal: false } }, include: { event: true } });
    const pack = await exportVenuePack(m.event.tournamentId!, { type: "STAFF", id: admin.id, name: admin.name, role: "SUPER_ADMIN" }, null);
    writeFileSync(file, JSON.stringify({ ...pack, testMatchId: m.id }));
    console.log(`exported ${pack.matches.length} matches; test match ${m.id}`);
  } else if (step === "score") {
    const pack = JSON.parse(readFileSync(file, "utf8")) as VenuePack & { testMatchId: string };
    const admin = pack.staff.find((s) => s.role === "SUPER_ADMIN")!;
    const actor = { type: "STAFF" as const, id: admin.id, name: admin.name, role: "SUPER_ADMIN" as const };
    const { match } = await stateOf(pack.testMatchId);
    const rules = rulesFor(match.event.sport.slug, match.event.rules, match.event.format);
    const main = controlsFor(rules).find((c) => c.perSide && ["POINT", "SCORE", "GAME_RESULT"].includes(c.kind))!;
    // Part 9: check in, open and start the match before scoring.
    const player = match.homeStudentId ?? (await prisma.teamMember.findFirstOrThrow({ where: { teamId: match.homeTeamId! } })).studentId;
    const { moveOp, startMatch } = await import("../../src/lib/match-ops");
    await moveOp(pack.testMatchId, "CHECK_IN_OPEN", actor);
    await checkIn(pack.testMatchId, { type: "STUDENT", id: player }, "PRESENT", "QR", {}, actor, null);
    await moveOp(pack.testMatchId, "READY", actor, { reason: "Venue readiness confirmed" });
    await startMatch(pack.testMatchId, actor);
    let seq = 0;
    for (let i = 0; i < 200; i++) {
      const s = (await stateOf(pack.testMatchId)).state;
      if (s.finished) break;
      const kind = s.phase === "SHOOTOUT" ? "SHOOTOUT" : rules.model === "PERIODS" || rules.model === "BOUT" ? (i % 3 === 2 ? "PERIOD_END" : main.kind) : main.kind;
      await syncScoreEvents(pack.testMatchId, "venue-phone-01", [{ id: `venue-ev-${i}`, seq: ++seq, kind, side: kind === "PERIOD_END" ? null : "HOME", value: kind === "SHOOTOUT" ? 1 : main.value ?? null, at: new Date(Date.now() + i).toISOString() }], actor);
    }
    await submitResult(pack.testMatchId, "Scored at the venue", actor, null);
    await confirmResult(pack.testMatchId, actor, null, { imported: true }); // single-person venue test only
    const m = await prisma.match.findUniqueOrThrow({ where: { id: pack.testMatchId } });
    console.log(`venue: ${m.status} ${m.resultStatus} ${m.homeScore}-${m.awayScore}, events ${await prisma.scoreEvent.count({ where: { matchId: m.id } })}`);
  } else if (step === "check") {
    const pack = JSON.parse(readFileSync(file, "utf8")) as { testMatchId: string };
    const m = await prisma.match.findUniqueOrThrow({ where: { id: pack.testMatchId } });
    const line = `${m.status} ${m.resultStatus} ${m.homeScore}-${m.awayScore}, events ${await prisma.scoreEvent.count({ where: { matchId: m.id } })}, attendance ${await prisma.attendance.count({ where: { matchId: m.id } })}`;
    console.log(`main: ${line}`);
    if (expect && line !== expect) { console.error(`MISMATCH: expected "${expect}"`); process.exitCode = 1; }
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
