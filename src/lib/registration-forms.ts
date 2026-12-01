// Tournament-specific registration form fields (Part 5). Organisers pick from safe, predefined field types; validation
// uses fixed options (lengths, ranges, a short list of formats) — no custom code or regular expressions are accepted.
// Fields belong to the tournament's settings, so they are versioned with them (Part 4) and registrations read the
// published version.
// (Relative imports only.)
import { z } from "zod";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { editable, recordSettingChange, type StaffActor } from "./tournament-settings";

export const FIELD_TYPES = {
  TEXT: "Short text", LONG_TEXT: "Long text", NUMBER: "Number", DATE: "Date", SELECT: "Dropdown", RADIO: "Radio options", CHECKBOX: "Checkbox (yes / no)",
  MULTI_SELECT: "Multi-select", FILE: "File upload", DECLARATION: "Declaration (must be accepted)", EMAIL: "Email address", PHONE: "Phone number",
} as const;
export type FieldType = keyof typeof FIELD_TYPES;
export const TEXT_FORMATS = { NONE: "Any text", DIGITS: "Digits only", ALPHANUMERIC: "Letters and digits only", UPPERCASE_CODE: "Code (capital letters, digits, - and /)" } as const;
const FORMAT_TEST: Record<keyof typeof TEXT_FORMATS, (v: string) => boolean> = {
  NONE: () => true,
  DIGITS: (v) => /^[0-9]+$/.test(v),
  ALPHANUMERIC: (v) => /^[A-Za-z0-9 ]+$/.test(v),
  UPPERCASE_CODE: (v) => /^[A-Z0-9/-]+$/.test(v),
};
export const FIELD_APPLIES = { INDIVIDUAL: "Individual registrations", TEAM: "Team registrations", BOTH: "Both" } as const;
export const FIELD_VISIBILITY = { APPLICANT: "Applicant fills it in", REVIEWERS: "Reviewers fill it in (applicants don't see it)" } as const;
const WITH_OPTIONS: FieldType[] = ["SELECT", "RADIO", "MULTI_SELECT"];

const validationSchema = z.object({
  min: z.number().finite().nullish(), max: z.number().finite().nullish(), integer: z.boolean().nullish(),
  minLength: z.number().int().min(0).max(5000).nullish(), maxLength: z.number().int().min(1).max(5000).nullish(),
  format: z.enum(Object.keys(TEXT_FORMATS) as [keyof typeof TEXT_FORMATS]).nullish(),
  minDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), maxDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
}).strict();
export type FieldValidation = z.infer<typeof validationSchema>;

export const fieldInputSchema = z.object({
  id: z.string().max(64).optional(),
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, "Use 2–40 lower-case letters, digits or _ (starting with a letter)"),
  label: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullish(),
  fieldType: z.enum(Object.keys(FIELD_TYPES) as [FieldType]),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  validation: validationSchema.default({}),
  appliesTo: z.enum(["INDIVIDUAL", "TEAM", "BOTH"]).default("INDIVIDUAL"),
  sportId: z.string().max(64).nullish(), eventId: z.string().max(64).nullish(), gender: z.enum(["MALE", "FEMALE", "MIXED"]).nullish(),
  visibility: z.enum(["APPLICANT", "REVIEWERS"]).default("APPLICANT"),
  lockedAfterSubmit: z.boolean().default(false),
});
export type FieldInput = z.infer<typeof fieldInputSchema>;

/** The field as it appears in a settings snapshot. */
export type FormField = { id: string; key: string; label: string; description: string | null; fieldType: FieldType; required: boolean; options: string[]; validation: FieldValidation; appliesTo: string; sportId: string | null; eventId: string | null; gender: string | null; sortOrder: number; visibility: string; lockedAfterSubmit: boolean };
export function toFormField(f: { id: string; key: string; label: string; description: string | null; fieldType: string; required: boolean; options: string; validation: string; appliesTo: string; sportId: string | null; eventId: string | null; gender: string | null; sortOrder: number; visibility: string; lockedAfterSubmit: boolean }): FormField {
  const parse = <T,>(s: string, d: T): T => { try { return JSON.parse(s) as T; } catch { return d; } };
  return { id: f.id, key: f.key, label: f.label, description: f.description, fieldType: f.fieldType as FieldType, required: f.required, options: parse(f.options, [] as string[]), validation: parse(f.validation, {} as FieldValidation), appliesTo: f.appliesTo, sportId: f.sportId, eventId: f.eventId, gender: f.gender, sortOrder: f.sortOrder, visibility: f.visibility, lockedAfterSubmit: f.lockedAfterSubmit };
}

// ---------------------------------------------------------------- managing fields (settings)
export async function saveFormField(tournamentId: string, raw: unknown, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_registration", actor, ip);
  const parsed = fieldInputSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, "Check the field.", Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])));
  const f = parsed.data;
  if (WITH_OPTIONS.includes(f.fieldType) && f.options.length < 2) throw new ApiError(400, "Give at least two options.", { options: "At least two" });
  if (WITH_OPTIONS.includes(f.fieldType) && new Set(f.options).size !== f.options.length) throw new ApiError(400, "Options must be different.", { options: "Duplicate option" });
  if (!WITH_OPTIONS.includes(f.fieldType)) f.options = [];
  const v = f.validation;
  if (v.min != null && v.max != null && v.min > v.max) throw new ApiError(400, "The minimum can't be above the maximum.", { "validation.min": "Above the maximum" });
  if (v.minLength != null && v.maxLength != null && v.minLength > v.maxLength) throw new ApiError(400, "The minimum length can't be above the maximum.", { "validation.minLength": "Above the maximum" });
  if (v.minDate && v.maxDate && v.minDate > v.maxDate) throw new ApiError(400, "The earliest date can't be after the latest.", { "validation.minDate": "After the latest" });
  if (f.fieldType === "DECLARATION" || f.fieldType === "CHECKBOX") f.validation = {};
  if (f.fieldType === "DECLARATION") f.required = true;
  if (f.visibility === "REVIEWERS" && (f.fieldType === "FILE" || f.fieldType === "DECLARATION")) throw new ApiError(400, "Files and declarations come from the applicant.", { visibility: "Applicant only" });
  if (f.eventId && !(await prisma.event.findFirst({ where: { id: f.eventId, tournamentId }, select: { id: true } }))) throw new ApiError(400, "That event isn't in this tournament.", { eventId: "Not in this tournament" });
  if (f.sportId && !(await prisma.event.findFirst({ where: { tournamentId, sportId: f.sportId }, select: { id: true } }))) throw new ApiError(400, "That sport isn't part of this tournament.", { sportId: "Not in this tournament" });
  const clash = await prisma.registrationFormField.findFirst({ where: { tournamentId, key: f.key, ...(f.id ? { NOT: { id: f.id } } : {}) } });
  if (clash) throw new ApiError(409, "Another field already uses this key.", { key: "Already used" });
  const data = { key: f.key, label: f.label, description: f.description ?? null, fieldType: f.fieldType, required: f.required, options: JSON.stringify(f.options), validation: JSON.stringify(f.validation), appliesTo: f.appliesTo, sportId: f.sportId ?? null, eventId: f.eventId ?? null, gender: f.gender ?? null, visibility: f.visibility, lockedAfterSubmit: f.lockedAfterSubmit };
  if (f.id) {
    const old = await prisma.registrationFormField.findFirst({ where: { id: f.id, tournamentId } });
    if (!old) throw new ApiError(404, "Field not found.");
    if (old.key !== f.key && (await prisma.registrationResponse.count({ where: { fieldId: old.id } }))) throw new ApiError(409, "Answers already use this key; keep it (change the label instead).", { key: "In use" });
    await prisma.registrationFormField.update({ where: { id: f.id }, data: { ...data, active: true } });
    await recordSettingChange(tournamentId, "Registration form field changed", `form.${f.key}`, toFormField(old), data, actor);
    return { id: f.id };
  }
  const max = await prisma.registrationFormField.aggregate({ where: { tournamentId }, _max: { sortOrder: true } });
  const created = await prisma.registrationFormField.create({ data: { ...data, tournamentId, sortOrder: (max._max.sortOrder ?? 0) + 1, createdById: actor.id } });
  await recordSettingChange(tournamentId, "Registration form field added", `form.${f.key}`, null, data, actor);
  return { id: created.id };
}
/** Removing hides the field from new registrations; answers already given stay with their registrations. */
export async function removeFormField(tournamentId: string, id: string, actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_registration", actor, ip);
  const f = await prisma.registrationFormField.findFirst({ where: { id, tournamentId, active: true } });
  if (!f) throw new ApiError(404, "Field not found.");
  await prisma.registrationFormField.update({ where: { id }, data: { active: false } });
  await recordSettingChange(tournamentId, "Registration form field removed", `form.${f.key}`, f.label, null, actor);
}
export async function moveFormField(tournamentId: string, id: string, dir: "up" | "down", actor: StaffActor, ip: string | null) {
  await editable(tournamentId, "tournament_settings.manage_registration", actor, ip);
  const all = await prisma.registrationFormField.findMany({ where: { tournamentId, active: true }, orderBy: { sortOrder: "asc" } });
  const i = all.findIndex((f) => f.id === id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= all.length) return;
  await prisma.$transaction([
    prisma.registrationFormField.update({ where: { id: all[i].id }, data: { sortOrder: all[j].sortOrder } }),
    prisma.registrationFormField.update({ where: { id: all[j].id }, data: { sortOrder: all[i].sortOrder } }),
  ]);
  await recordSettingChange(tournamentId, "Registration form reordered", `form.${all[i].key}`, null, dir, actor);
}

// ---------------------------------------------------------------- using fields
/** Fields that apply to this registration (kind, event, sport, category), in order. */
export function fieldsFor(fields: FormField[], kind: "entry" | "team", ev: { id: string; sportId: string; gender: string }, who: "APPLICANT" | "REVIEWERS" | "ALL" = "APPLICANT"): FormField[] {
  return fields
    .filter((f) => (kind === "entry" ? f.appliesTo !== "TEAM" : f.appliesTo !== "INDIVIDUAL"))
    .filter((f) => (!f.eventId || f.eventId === ev.id) && (!f.sportId || f.sportId === ev.sportId) && (!f.gender || f.gender === ev.gender))
    .filter((f) => who === "ALL" || f.visibility === who)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Validates one answer. Returns the value to store, or throws with a field error. */
export function checkValue(f: FormField, raw: unknown): unknown {
  const bad = (msg: string): never => { throw new ApiError(400, `${f.label}: ${msg}`, { [f.key]: msg }); };
  const empty = raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0);
  if (empty) return null;
  const v = f.validation ?? {};
  switch (f.fieldType) {
    case "TEXT": case "LONG_TEXT": {
      if (typeof raw !== "string") bad("Enter text.");
      const s = (raw as string).trim();
      const maxLen = v.maxLength ?? (f.fieldType === "TEXT" ? 200 : 2000);
      if (s.length > maxLen) bad(`At most ${maxLen} characters.`);
      if (v.minLength && s.length < v.minLength) bad(`At least ${v.minLength} characters.`);
      if (v.format && !FORMAT_TEST[v.format](s)) bad(TEXT_FORMATS[v.format] + ".");
      return s;
    }
    case "NUMBER": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      if (!Number.isFinite(n)) bad("Enter a number.");
      if (v.integer && !Number.isInteger(n)) bad("Enter a whole number.");
      if (v.min != null && n < v.min) bad(`At least ${v.min}.`);
      if (v.max != null && n > v.max) bad(`At most ${v.max}.`);
      return n;
    }
    case "DATE": {
      if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) bad("Enter a valid date.");
      if (v.minDate && (raw as string) < v.minDate) bad(`On or after ${v.minDate}.`);
      if (v.maxDate && (raw as string) > v.maxDate) bad(`On or before ${v.maxDate}.`);
      return raw;
    }
    case "SELECT": case "RADIO":
      if (typeof raw !== "string" || !f.options.includes(raw)) bad("Choose one of the options.");
      return raw;
    case "MULTI_SELECT": {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string" || !f.options.includes(x))) bad("Choose from the options.");
      const arr = [...new Set(raw as string[])];
      if (v.min != null && arr.length < v.min) bad(`Choose at least ${v.min}.`);
      if (v.max != null && arr.length > v.max) bad(`Choose at most ${v.max}.`);
      return arr;
    }
    case "CHECKBOX": case "DECLARATION":
      if (typeof raw !== "boolean") bad("Tick or untick the box.");
      return raw ? true : null;
    case "EMAIL":
      if (typeof raw !== "string" || !/^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/.test(raw.trim())) bad("Enter a valid email address.");
      return (raw as string).trim().toLowerCase();
    case "PHONE":
      if (typeof raw !== "string" || !/^\+?[0-9][0-9 -]{6,18}[0-9]$/.test(raw.trim())) bad("Enter a valid phone number.");
      return (raw as string).trim();
    case "FILE":
      bad("Upload the file with the upload button.");
  }
  return null;
}

/** Required answers missing (files and declarations included). `answers` maps key → stored value. */
export function missingAnswers(fields: FormField[], answers: Map<string, unknown>): FormField[] {
  return fields.filter((f) => f.required && f.visibility === "APPLICANT" && (answers.get(f.key) === undefined || answers.get(f.key) === null || answers.get(f.key) === false));
}
