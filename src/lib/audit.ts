import { prisma } from "./prisma";
import type { AuditAction, Role } from "./constants";

export type Actor =
  | { type: "STAFF"; id: string; name: string; role: Role }
  | { type: "STUDENT"; id: string; name: string }
  | { type: "SYSTEM" };

export async function audit(input: {
  actor: Actor;
  action: AuditAction;
  summary: string;
  studentId?: string | null;
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
  /** Old and new values of what changed, and the reason given (shown in the audit log). */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string | null;
  /** SUCCESS (default) | DENIED | FAILED */
  outcome?: "SUCCESS" | "DENIED" | "FAILED";
  ip?: string | null;
}): Promise<void> {
  const a = input.actor;
  await prisma.auditLog.create({
    data: {
      actorType: a.type,
      actorId: a.type === "SYSTEM" ? null : a.id,
      actorName: a.type === "SYSTEM" ? "System" : a.name,
      actorRole: a.type === "STAFF" ? a.role : a.type === "STUDENT" ? "STUDENT" : null,
      action: input.action,
      summary: input.summary,
      studentId: input.studentId ?? null,
      entityType: input.entityType,
      entityId: input.entityId,
      details: input.details ? JSON.stringify(input.details) : null,
      before: input.before ? JSON.stringify(input.before) : null,
      after: input.after ? JSON.stringify(input.after) : null,
      reason: input.reason ?? null,
      outcome: input.outcome ?? "SUCCESS",
      ip: input.ip ?? null,
    },
  });
}
