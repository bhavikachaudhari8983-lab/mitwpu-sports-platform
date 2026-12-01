import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireViewer } from "@/lib/registration-api";
import { prisma } from "@/lib/prisma";
import { myInstitutionIds } from "@/lib/permissions";
import { loadOpMatch, recordCheckin, requestException, submitTeamSheet } from "@/lib/match-ops";
import { answerDispute, raiseDispute, type Requester } from "@/lib/match-results";
import { participantMatch, sheetSchema } from "@/lib/match-views";
import { saveEvidence } from "@/lib/match-files";

const id = z.string().min(1).max(64);
const schema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("sheet-submit"), teamId: id, sheet: sheetSchema }),
  z.object({ op: z.literal("arrived"), teamId: id, managerPresent: z.boolean() }),
  z.object({ op: z.literal("exception-request"), teamId: id, studentId: id, reason: z.string().trim().max(1000) }),
  z.object({ op: z.literal("dispute"), teamId: id.nullish(), reason: z.string().trim().max(300), description: z.string().trim().max(3000).nullish() }),
  z.object({ op: z.literal("dispute-answer"), disputeId: id, teamId: id.nullish(), response: z.string().trim().max(3000) }),
]);

/**
 * The applicant side of a match: a team's manager (or its institution's representative) and the athletes in it.
 * Unrelated people get 404. Team managers act only for their own team.
 */
async function sideOfViewer(matchId: string) {
  const v = await requireViewer();
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { publishedAt: true, homeTeamId: true, awayTeamId: true, homeStudentId: true, awayStudentId: true, homeTeam: { select: { managerId: true, institutionId: true, members: { select: { studentId: true } } } }, awayTeam: { select: { managerId: true, institutionId: true, members: { select: { studentId: true } } } } } });
  if (!m || !m.publishedAt) throw new ApiError(404, "Match not found");
  const teams: string[] = [];
  if (v.type === "STAFF") {
    const insts = await myInstitutionIds({ id: v.id, role: v.role });
    for (const [tid, t] of [[m.homeTeamId, m.homeTeam], [m.awayTeamId, m.awayTeam]] as const) if (tid && t && (t.managerId === v.id || (t.institutionId && insts.includes(t.institutionId)))) teams.push(tid);
    if (!teams.length) throw new ApiError(404, "Match not found");
  } else {
    const inMatch = m.homeStudentId === v.id || m.awayStudentId === v.id || [...(m.homeTeam?.members ?? []), ...(m.awayTeam?.members ?? [])].some((x) => x.studentId === v.id);
    if (!inMatch) throw new ApiError(404, "Match not found");
  }
  return { v, teams };
}

export const GET = route<{ params: Promise<{ matchId: string }> }>(async (_req, { params }) => {
  const { matchId } = await params;
  const { v, teams } = await sideOfViewer(matchId);
  return ok(await participantMatch(matchId, v, teams));
});

export const POST = route<{ params: Promise<{ matchId: string }> }>(async (req, { params }) => {
  const { matchId } = await params;
  const { v, teams } = await sideOfViewer(matchId);
  const ip = clientIp(req);
  // Multipart: a protest with an evidence file.
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const fd = await req.formData();
    const file = fd.get("file");
    const reason = String(fd.get("reason") ?? ""), description = String(fd.get("description") ?? ""), teamId = String(fd.get("teamId") ?? "") || null;
    const ev = file instanceof File && file.size ? await saveEvidence(new Uint8Array(await file.arrayBuffer())) : null;
    return ok({ dispute: await raiseDispute(matchId, requester(v, teams, teamId), { reason, description, evidenceKey: ev?.key ?? null, evidenceMime: ev?.mime ?? null }, ip) });
  }
  const input = await parseJson(req, schema);
  const staffOnly = () => { if (v.type !== "STAFF") throw new ApiError(403, "Only the team's manager can do this."); return { type: "STAFF" as const, id: v.id, name: v.name, role: v.role as never }; };
  const ownTeam = (t: string) => { if (!teams.includes(t)) throw new ApiError(403, "You can act only for your own team."); };
  switch (input.op) {
    case "sheet-submit": { const a = staffOnly(); ownTeam(input.teamId); return ok({ sheet: await submitTeamSheet(matchId, input.teamId, input.sheet, a, ip) }); }
    case "arrived": {
      const a = staffOnly(); ownTeam(input.teamId);
      await recordCheckin(matchId, { type: "TEAM", id: input.teamId }, "CHECKED_IN", "Arrival confirmed by the team manager", a, ip);
      if (input.managerPresent) await recordCheckin(matchId, { type: "MANAGER", id: input.teamId }, "CHECKED_IN", `${a.name} present`, a, ip);
      break;
    }
    case "exception-request": {
      const a = staffOnly(); ownTeam(input.teamId);
      const m = await loadOpMatch(matchId);
      const team = input.teamId === m.homeTeamId ? m.homeTeam : m.awayTeam;
      if (!team?.members.some((x) => x.studentId === input.studentId)) throw new ApiError(400, "That player isn't in your squad.");
      await requestException(matchId, input.studentId, input.reason, a, ip);
      break;
    }
    case "dispute": return ok({ dispute: await raiseDispute(matchId, requester(v, teams, input.teamId ?? null), { reason: input.reason, description: input.description ?? null }, ip) });
    case "dispute-answer": await answerDispute(input.disputeId, requester(v, teams, input.teamId ?? null), input.response, ip); break;
  }
  return ok({ ok: true });
});

function requester(v: Awaited<ReturnType<typeof requireViewer>>, teams: string[], teamId: string | null): Requester {
  if (v.type === "STUDENT") return { type: "STUDENT", studentId: v.id, name: v.name };
  const t = teamId ?? teams[0];
  if (!t || !teams.includes(t)) throw new ApiError(403, "You can act only for your own team.");
  return { type: "TEAM", teamId: t, staff: { type: "STAFF", id: v.id, name: v.name, role: v.role as never } };
}
