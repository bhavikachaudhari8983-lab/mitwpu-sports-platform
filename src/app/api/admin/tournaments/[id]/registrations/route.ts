import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { requireStaffApi } from "@/lib/rbac";
import type { Viewer } from "@/lib/registration-workflow";
import { loadSubject } from "@/lib/registration-workflow";
import {
  addReviewNote, approveRegistration, assignReviewer, cancelRegistration, decideWithdrawal, exportRegistrations, extendCorrection, listRegistrations, markDocumentsMissing, passStep,
  promoteFromWaitlist, rejectRegistration, removeFromWaitlist, reopenRegistration, requestCorrection, reviewDocument, setPriority, setWaitlistPriority, waitlistRegistration, withdrawOnBehalf,
  filtersFrom,
} from "@/lib/registration-review";

const id = z.string().min(1).max(64);
const kind = z.enum(["entry", "team"]);
const reason = z.string().max(2000);
const schema = z.union([
  z.object({ op: z.literal("approve"), kind, id, notes: z.string().max(2000).nullish() }),
  z.object({ op: z.literal("reject"), kind, id, reason }),
  z.object({ op: z.literal("reopen"), kind, id, reason }),
  z.object({ op: z.literal("pass-step"), kind, id, stage: z.enum(["DOCUMENTS", "INSTITUTION"]), notes: z.string().max(2000).nullish() }),
  z.object({ op: z.literal("document"), docId: id, decision: z.enum(["ACCEPTED", "REJECTED", "NEEDS_CORRECTION"]), reviewNote: z.string().max(1000).nullish(), expiresAt: z.string().max(10).nullish() }),
  z.object({ op: z.literal("missing-documents"), kind, id, items: z.array(z.string().max(80)).max(50), reason }),
  z.object({ op: z.literal("correction"), kind, id, fields: z.array(z.string().max(80)).max(100).default([]), documents: z.array(z.string().max(80)).max(50).default([]), message: reason, deadline: z.string().max(30).nullish() }),
  z.object({ op: z.literal("extend-correction"), kind, id, deadline: z.string().max(30) }),
  z.object({ op: z.literal("waitlist"), kind, id, reason }),
  z.object({ op: z.literal("promote"), kind, id }),
  z.object({ op: z.literal("waitlist-priority"), kind, id, priority: z.coerce.number().int().min(-100).max(100) }),
  z.object({ op: z.literal("remove-waitlist"), kind, id, reason }),
  z.object({ op: z.literal("cancel"), kind, id, reason }),
  z.object({ op: z.literal("withdraw"), kind, id, reason }),
  z.object({ op: z.literal("decide-withdrawal"), kind, id, approve: z.boolean(), note: z.string().max(1000).default("") }),
  z.object({ op: z.literal("assign"), kind, id, reviewerId: id.nullable() }),
  z.object({ op: z.literal("note"), kind, id, note: reason }),
  z.object({ op: z.literal("priority"), kind, id, priority: z.coerce.number().int().min(0).max(3) }),
]);
const date = (v: string | null | undefined, field: string) => {
  if (!v) return null;
  const d = new Date(/T\d{2}:\d{2}$/.test(v) ? `${v}:00+05:30` : v);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, "Enter a valid date and time.", { [field]: "Invalid" });
  return d;
};
/** Review list (JSON), or the filtered list as CSV with ?export=csv (audited). Tournament scope is checked inside. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tid } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const v: Viewer = { type: "STAFF", id: staff.id, name: staff.name, role: staff.role };
  const u = new URL(req.url);
  const f = filtersFrom(u.searchParams);
  if (u.searchParams.get("export") === "csv") {
    const { csv } = await exportRegistrations({ tournamentId: tid }, f, v, clientIp(req));
    return new Response(`﻿${csv}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="registrations-${tid}.csv"`, "Cache-Control": "private, no-store" } });
  }
  return ok(await listRegistrations(tid, f, v));
});

/** Reviewer actions. Each checks its own permission in the registration's tournament (which must be this one). */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const { id: tid } = await params;
  const staff = await requireStaffApi(["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const v: Viewer = { type: "STAFF", id: staff.id, name: staff.name, role: staff.role };
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  if ("kind" in input && (await loadSubject(input.kind, input.id)).tournamentId !== tid) throw new ApiError(404, "Registration not found.");
  switch (input.op) {
    case "approve": await approveRegistration(input.kind, input.id, input.notes ?? null, v, ip); break;
    case "reject": await rejectRegistration(input.kind, input.id, input.reason, v, ip); break;
    case "reopen": await reopenRegistration(input.kind, input.id, input.reason, v, ip); break;
    case "pass-step": await passStep(input.kind, input.id, input.stage, input.notes ?? null, v, ip); break;
    case "document": await reviewDocument(input.docId, input.decision, input.reviewNote ?? null, v, ip, { expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T23:59:59+05:30`) : null }); break;
    case "missing-documents": await markDocumentsMissing(input.kind, input.id, input.items, input.reason, v, ip); break;
    case "correction": await requestCorrection(input.kind, input.id, { fields: input.fields, documents: input.documents, message: input.message, deadline: date(input.deadline, "deadline") }, v, ip); break;
    case "extend-correction": await extendCorrection(input.kind, input.id, date(input.deadline, "deadline")!, v, ip); break;
    case "waitlist": await waitlistRegistration(input.kind, input.id, input.reason, v, ip); break;
    case "promote": await promoteFromWaitlist(input.kind, input.id, v, ip); break;
    case "waitlist-priority": await setWaitlistPriority(input.kind, input.id, input.priority, v); break;
    case "remove-waitlist": await removeFromWaitlist(input.kind, input.id, input.reason, v, ip); break;
    case "cancel": await cancelRegistration(input.kind, input.id, input.reason, v, ip); break;
    case "withdraw": await withdrawOnBehalf(input.kind, input.id, input.reason, v, ip); break;
    case "decide-withdrawal": await decideWithdrawal(input.kind, input.id, input.approve, input.note, v, ip); break;
    case "assign": await assignReviewer(input.kind, input.id, input.reviewerId, v, ip); break;
    case "note": await addReviewNote(input.kind, input.id, input.note, v); break;
    case "priority": await setPriority(input.kind, input.id, input.priority, v); break;
  }
  return ok({ ok: true });
});
