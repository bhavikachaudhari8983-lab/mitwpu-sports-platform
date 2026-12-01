// Shared enumerations. Stored as strings in the DB so the schema stays portable (SQLite ⇄ PostgreSQL).

/** The platform belongs to MIT-WPU Sports & Gymkhana (Sports Sphere is only a student club). */
export const APP_NAME = "MIT-WPU Sports & Gymkhana";
export const UNIVERSITY_SHORT = "MIT-WPU";
export const DEPARTMENT_NAME = "Sports & Gymkhana";
/** Prefix printed on Sports IDs, e.g. WPU-26-4F7K2Q */
export const ID_PREFIX = "WPU";
/** The university hosting the games. Stored on MIT-WPU students' records; NEXT_PUBLIC_UNIVERSITY_NAME overrides it. */
export const UNIVERSITY_NAME = process.env.NEXT_PUBLIC_UNIVERSITY_NAME ?? "MIT World Peace University";
/** Demo placeholder until the department confirms its official address. */
export const CONTACT_EMAIL = "sports.office@mitwpu.example";
export const CONTACT_PHONE = "+91 20 5550 0100";

export const STATUSES = ["DRAFT", "PENDING", "VERIFIED", "APPROVED", "FLAGGED", "REJECTED"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  DRAFT: "Draft",
  PENDING: "Pending",
  VERIFIED: "Verified",
  APPROVED: "Approved",
  FLAGGED: "Flagged",
  REJECTED: "Rejected",
};

export const STUDENT_TYPES = ["OUR_INDIAN", "OUTSIDE_INDIAN", "INTERNATIONAL"] as const;
export type StudentType = (typeof STUDENT_TYPES)[number];

export const STUDENT_TYPE_LABEL: Record<StudentType, string> = {
  OUR_INDIAN: "MIT-WPU student (Indian)",
  OUTSIDE_INDIAN: "Other university (Indian)",
  INTERNATIONAL: "International / OCI / NRI",
};

export const ROLES = ["STUDENT", "OFFICIAL", "ADMIN", "SUPER_ADMIN", "MEDICAL", "COACH", "TEAM_MANAGER", "REPRESENTATIVE"] as const;
export type Role = (typeof ROLES)[number];
/** TEAM_MANAGER: a visiting (or our own) institution's manager who registers and manages only their own squads. */
export const STAFF_ROLES = ["OFFICIAL", "ADMIN", "SUPER_ADMIN", "MEDICAL", "COACH", "TEAM_MANAGER", "REPRESENTATIVE"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/**
 * True if `role` may do something allowed for `allowed`. A Super Admin can do everything an Admin can (and,
 * separately, manage admin accounts). Use this everywhere instead of `allowed.includes(role)`.
 */
export function roleSatisfies(role: string | null | undefined, allowed: readonly string[]): boolean {
  if (!role) return false;
  return allowed.includes(role) || (role === "SUPER_ADMIN" && allowed.includes("ADMIN"));
}
/** Roles only a Super Admin may create, change or deactivate. */
export const ADMIN_ROLES: readonly StaffRole[] = ["ADMIN", "SUPER_ADMIN"];

export const ROLE_LABEL: Record<Role, string> = {
  STUDENT: "Student",
  OFFICIAL: "Official",
  ADMIN: "Admin",
  SUPER_ADMIN: "Super admin",
  MEDICAL: "Medical",
  COACH: "Coach",
  TEAM_MANAGER: "Team manager",
  REPRESENTATIVE: "Institution user",
};

export const DOC_TYPES = [
  "PHOTO",
  "SELFIE",
  "REFERENCE_PHOTO",
  "CLASS10",
  "COLLEGE_ID",
  "BONAFIDE",
  "PASSPORT",
  "VISA",
  "FRRO",
  "MEDICAL_CERT",
  "GUARDIAN_CONSENT",
  "ACHIEVEMENT",
  "ID_PROOF",
  "AIU_CARD",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_LABEL: Record<DocType, string> = {
  PHOTO: "Passport-size photo",
  SELFIE: "Live selfie",
  REFERENCE_PHOTO: "Verified source photo",
  CLASS10: "Class 10 certificate",
  COLLEGE_ID: "College ID card",
  BONAFIDE: "Bonafide letter",
  PASSPORT: "Passport photo page",
  VISA: "Student visa",
  FRRO: "FRRO residence permit",
  MEDICAL_CERT: "Medical fitness certificate",
  GUARDIAN_CONSENT: "Parent/guardian consent",
  ACHIEVEMENT: "Achievement certificate",
  ID_PROOF: "Government photo ID",
  AIU_CARD: "AIU Sports ID card / Student Certificate",
};

/** Documents a student may upload themselves (others come from verified sources). */
export const STUDENT_UPLOADABLE: readonly DocType[] = [
  "PHOTO",
  "SELFIE",
  "COLLEGE_ID",
  "BONAFIDE",
  "PASSPORT",
  "VISA",
  "FRRO",
  "MEDICAL_CERT",
  "GUARDIAN_CONSENT",
  "ACHIEVEMENT",
  "ID_PROOF",
  "AIU_CARD",
];

/** Which staff roles may view which document types. Students may always view their own. */
export const DOC_ACCESS: Record<DocType, readonly StaffRole[]> = {
  PHOTO: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"],
  SELFIE: ["ADMIN", "OFFICIAL"],
  REFERENCE_PHOTO: ["ADMIN", "OFFICIAL"],
  CLASS10: ["ADMIN", "OFFICIAL"],
  COLLEGE_ID: ["ADMIN", "OFFICIAL"],
  AIU_CARD: ["ADMIN", "OFFICIAL"],
  BONAFIDE: ["ADMIN", "OFFICIAL"],
  PASSPORT: ["ADMIN", "OFFICIAL"],
  VISA: ["ADMIN", "OFFICIAL"],
  FRRO: ["ADMIN", "OFFICIAL"],
  MEDICAL_CERT: ["ADMIN", "MEDICAL"],
  GUARDIAN_CONSENT: ["ADMIN", "MEDICAL"],
  ACHIEVEMENT: ["ADMIN", "OFFICIAL", "COACH"],
  ID_PROOF: ["ADMIN", "OFFICIAL"],
};

export const DOC_SOURCES = ["UPLOAD", "CAMERA", "DIGILOCKER", "AADHAAR_OFFLINE", "ERP", "PASSPORT", "SEED"] as const;
export type DocSource = (typeof DOC_SOURCES)[number];

export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const UPLOAD_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;

export const GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_LABEL: Record<Gender, string> = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

export const EVENT_GENDERS = ["MALE", "FEMALE", "MIXED"] as const;
export type EventGender = (typeof EVENT_GENDERS)[number];

export const CHECK_TYPES = [
  "ERP_NAME_MATCH",
  "ERP_DOB_MATCH",
  "ADMISSIONS_DOB_MATCH",
  "ADMISSIONS_NAME_MATCH",
  "MRZ_CHECK",
  "DUPLICATE",
  "SAME_PERSON_OTHER_DOB",
] as const;
export type CheckType = (typeof CHECK_TYPES)[number];

export const CHECK_LABEL: Record<CheckType, string> = {
  ERP_NAME_MATCH: "Name: ERP vs DigiLocker",
  ERP_DOB_MATCH: "Date of birth: ERP vs DigiLocker",
  ADMISSIONS_DOB_MATCH: "Date of birth: passport vs admissions record",
  ADMISSIONS_NAME_MATCH: "Name: passport vs admissions record",
  MRZ_CHECK: "Passport MRZ check digits",
  DUPLICATE: "Duplicate identity check",
  SAME_PERSON_OTHER_DOB: "Same name & Aadhaar digits on another profile with a different DOB",
};

export const DOB_SOURCES = ["DIGILOCKER", "AADHAAR_OFFLINE", "MANUAL", "PASSPORT", "ADMIN_CORRECTION"] as const;
export type DobSource = (typeof DOB_SOURCES)[number];
/** How the date of birth was verified, in plain words (student, desk and admin screens). */
export const DOB_SOURCE_LABEL: Record<DobSource, string> = {
  DIGILOCKER: "DigiLocker",
  AADHAAR_OFFLINE: "Aadhaar Offline e-KYC",
  MANUAL: "Government ID, checked at the desk",
  PASSPORT: "Passport (MRZ check)",
  ADMIN_CORRECTION: "Admin correction",
};

/** Government photo IDs accepted on the manual identity route. */
export const ID_DOC_TYPES = ["AADHAAR_CARD", "PASSPORT", "PAN", "DRIVING_LICENCE", "VOTER_ID"] as const;
export type IdDocType = (typeof ID_DOC_TYPES)[number];
export const ID_DOC_LABEL: Record<IdDocType, string> = {
  AADHAAR_CARD: "Aadhaar card",
  PASSPORT: "Indian passport",
  PAN: "PAN card",
  DRIVING_LICENCE: "Driving licence",
  VOTER_ID: "Voter ID",
};

export const AUDIT_ACTIONS = [
  "LOGIN",
  "LOGIN_FAILED",
  "LOGOUT",
  "OTP_SENT",
  "REGISTRATION_STARTED",
  "IDENTITY_VERIFIED",
  "VERIFICATION_MISMATCH",
  "DUPLICATE_BLOCKED",
  "DOCUMENT_UPLOADED",
  "DOCUMENT_DELETED",
  "DOCUMENT_VIEWED",
  "REGISTRATION_SUBMITTED",
  "STATUS_CHANGED",
  "DOB_CHANGED",
  "DOB_CHANGE_REQUESTED",
  "DOB_CHANGE_DECLINED",
  "AGE_CONCERN_RAISED",
  "AGE_CONCERN_RESOLVED",
  "EVENT_WITHDRAWN",
  "EVENT_CHANGE_REQUESTED",
  "EVENT_CHANGE_DECIDED",
  "COMPETITION_CHANGED",
  "TEAM_CHANGED",
  "FIXTURES_GENERATED",
  "DRAW_CREATED",
  "DRAW_CHANGED",
  "DRAW_APPROVED",
  "DRAW_LOCKED",
  "DRAW_UNLOCKED",
  "DRAW_PUBLISHED",
  "READINESS_OVERRIDDEN",
  "FIXTURE_CHANGED",
  "FIXTURES_AUTO_SCHEDULED",
  "VENUE_CHANGED",
  "MATCH_STATUS_CHANGED",
  "OFFICIAL_ASSIGNED",
  "MATCH_NOTE_ADDED",
  "MATCH_CHECKIN",
  "TEAM_SHEET_SUBMITTED",
  "TEAM_SHEET_REVIEWED",
  "MATCH_INCIDENT",
  "MATCH_SUBSTITUTION",
  "RESULT_SUBMITTED",
  "RESULT_REVIEWED",
  "RESULT_CORRECTION",
  "DISPUTE_CHANGED",
  "SYNC_CONFLICT",
  "MATCH_SCORED",
  "RESULTS_FINALISED",
  "CERTIFICATE_ISSUED",
  "CERTIFICATE_REVOKED",
  "CERTIFICATE_VERIFIED",
  "ANNOUNCEMENT_SENT",
  "MEASUREMENT_RECORDED",
  "WEIGH_IN_RECORDED",
  "PASSPORT_VERIFIED",
  "IDENTITY_SUBMITTED",
  "TOURNAMENT_CHANGED",
  "NOTIFICATION_SENT",
  "ID_DOCUMENT_VERIFIED",
  "COLLEGE_CONFIRMED",
  "QR_ISSUED",
  "QR_SCANNED",
  "SETTINGS_CHANGED",
  "STAFF_CHANGED",
  "DELETION_REQUESTED",
  "DELETION_COMPLETED",
  "DELETION_DECLINED",
  "DATA_EXPORTED",
  "RETENTION_PURGE",
  // Part 1: accounts, roles and access
  "ACCOUNT_INVITED",
  "ACCOUNT_STATUS_CHANGED",
  "ACCOUNT_ROLE_CHANGED",
  "ROLE_ASSIGNED",
  "ROLE_REVOKED",
  "PASSWORD_RESET_REQUESTED",
  "PASSWORD_CHANGED",
  "SESSIONS_REVOKED",
  "LOGIN_LOCKED",
  "ACCESS_DENIED",
  "INSTITUTION_CREATED",
  "INSTITUTION_CHANGED",
  "INSTITUTION_STATUS_CHANGED",
  "INSTITUTION_MERGED",
  "INSTITUTION_MAPPING",
  "REPRESENTATIVE_REQUESTED",
  "REPRESENTATIVE_DECIDED",
  "REPRESENTATIVE_REVOKED",
  "INVITATION_SENT",
  "INVITATION_RESPONDED",
  "INVITATION_CHANGED",
  "DELEGATION_CHANGED",
  "DELEGATION_SUBMITTED",
  "DELEGATION_REVIEWED",
  "INSTITUTION_DOCUMENT_UPLOADED",
  "INSTITUTION_DOCUMENT_REVIEWED",
  "INSTITUTION_DOCUMENT_DOWNLOADED",
  // Part 5: registrations
  "REGISTRATION_CHANGED", "REGISTRATION_REVIEWED", "REGISTRATION_DOCUMENT_UPLOADED", "REGISTRATION_DOCUMENT_REVIEWED", "REGISTRATION_DOCUMENT_VIEWED",
  // Part 6: verification
  "VERIFICATION_DECIDED", "VERIFICATION_RESPONSE", "VERIFICATION_APPEAL",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const WIZARD_STEPS = [
  { id: "identity", label: "Identity" },
  { id: "selfie", label: "Selfie" },
  { id: "personal", label: "Personal" },
  { id: "academic", label: "Academic" },
  { id: "sports", label: "Sports" },
  { id: "medical", label: "Medical & consent" },
  { id: "review", label: "Review" },
] as const;
export type WizardStepId = (typeof WIZARD_STEPS)[number]["id"];

export function isStatus(v: string): v is Status {
  return (STATUSES as readonly string[]).includes(v);
}
export function isStudentType(v: string): v is StudentType {
  return (STUDENT_TYPES as readonly string[]).includes(v);
}
export function isDocType(v: string): v is DocType {
  return (DOC_TYPES as readonly string[]).includes(v);
}
export function isStaffRole(v: string): v is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(v);
}

export const FORMATS = ["LEAGUE", "KNOCKOUT", "GROUPS_KNOCKOUT", "DOUBLE_ELIMINATION", "SWISS", "RACE"] as const;
export type Format = (typeof FORMATS)[number];
export const FORMAT_LABEL: Record<Format, string> = {
  LEAGUE: "League (everyone plays everyone)",
  KNOCKOUT: "Knockout (single elimination)",
  GROUPS_KNOCKOUT: "Groups, then knockout",
  DOUBLE_ELIMINATION: "Double elimination (4/8/16/32 entrants)",
  SWISS: "Swiss (paired by results each round)",
  RACE: "Ranked results: heats and lanes (times, distances, scores)",
};

export const MATCH_STATUSES = ["SCHEDULED", "LIVE", "COMPLETED", "WALKOVER"] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const CERT_KINDS = ["PARTICIPATION", "GOLD", "SILVER", "BRONZE", "AWARD", "OFFICIAL", "REFEREE", "VOLUNTEER", "ORGANISER"] as const;
export type CertKind = (typeof CERT_KINDS)[number];
export const CERT_LABEL: Record<CertKind, string> = {
  PARTICIPATION: "Certificate of Participation", GOLD: "Gold Medal", SILVER: "Silver Medal", BRONZE: "Bronze Medal",
  AWARD: "Certificate of Award", OFFICIAL: "Certificate of Appreciation", REFEREE: "Certificate of Appreciation", VOLUNTEER: "Certificate of Appreciation", ORGANISER: "Certificate of Appreciation",
};
/** Certificates for people who aren't competing athletes. */
export const STAFF_CERT_KINDS = ["OFFICIAL", "REFEREE", "VOLUNTEER", "ORGANISER"] as const;
export const MEDAL_FOR_POSITION: Record<number, CertKind> = { 1: "GOLD", 2: "SILVER", 3: "BRONZE" };

export const AUDIENCES = ["EVERYONE", "ATHLETES", "EVENT", "CAPTAINS", "OFFICIALS", "COACHES", "MEDICAL"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_LABEL: Record<Audience, string> = {
  EVERYONE: "Everyone (athletes and staff)",
  ATHLETES: "All approved athletes",
  EVENT: "Athletes in one event",
  CAPTAINS: "Team captains",
  OFFICIALS: "Officials",
  COACHES: "Coaches",
  MEDICAL: "Medical staff",
};
