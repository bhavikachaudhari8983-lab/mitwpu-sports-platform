-- Live database catch-up, generated 1 Dec 2026 with `prisma migrate diff` FROM the live Supabase database (read-only
-- introspection) TO prisma/schema.prisma at Parts 1–10 + the project-wide UX phase. Replaces
-- 2026-11-30-live-to-current.sql (which only reached Part 3).
--
-- Contents: 71 new tables, new columns (every new required column has a default), indexes and foreign keys.
-- No DROP, no RENAME, no type change. The only loosening: Certificate.studentId becomes optional.
--
-- Rehearsed on PostgreSQL (PGlite 0.6.1) from the exact live schema (commit f603cc7): applied cleanly in one
-- transaction; afterwards `prisma migrate diff` against prisma/schema.prisma was EMPTY; the unit suite (174 tests)
-- passed against it.
--
-- Valid only for the live schema it was generated against: if the live database changes first, regenerate it.
-- Run it in ONE transaction, after a backup (docs/PRODUCTION-MIGRATION-PLAN.md).
-- AlterTable
ALTER TABLE "Announcement" ADD COLUMN     "attachmentKey" TEXT,
ADD COLUMN     "attachmentMime" TEXT,
ADD COLUMN     "attachmentName" TEXT,
ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'GENERAL',
ADD COLUMN     "priority" TEXT NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "publishAt" TIMESTAMP(3),
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
ADD COLUMN     "tournamentId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3),
ADD COLUMN     "updatedById" TEXT,
ADD COLUMN     "updatedByName" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "after" TEXT,
ADD COLUMN     "before" TEXT,
ADD COLUMN     "outcome" TEXT NOT NULL DEFAULT 'SUCCESS',
ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "Certificate" ADD COLUMN     "awardName" TEXT,
ADD COLUMN     "recipientRef" TEXT,
ADD COLUMN     "reissuedFromId" TEXT,
ALTER COLUMN "studentId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "College" ADD COLUMN     "institutionId" TEXT;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "breakMinutes" INTEGER,
ADD COLUMN     "formatOptions" TEXT,
ADD COLUMN     "groupCount" INTEGER,
ADD COLUMN     "qualifiersPerGroup" INTEGER,
ADD COLUMN     "rules" TEXT,
ADD COLUMN     "seeding" TEXT NOT NULL DEFAULT 'RANDOM',
ADD COLUMN     "substitutesMax" INTEGER,
ADD COLUMN     "swissRounds" INTEGER,
ADD COLUMN     "tieBreakers" TEXT;

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "bracket" TEXT,
ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "confirmedById" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "drawId" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "group" TEXT,
ADD COLUMN     "liveState" TEXT,
ADD COLUMN     "loserNextMatchId" TEXT,
ADD COLUMN     "loserNextSide" TEXT,
ADD COLUMN     "matchNumber" INTEGER,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "opStatus" TEXT NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN     "opStatusReason" TEXT,
ADD COLUMN     "primaryDeviceId" TEXT,
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "publishedById" TEXT,
ADD COLUMN     "refereeNotes" TEXT,
ADD COLUMN     "reminderSentAt" TIMESTAMP(3),
ADD COLUMN     "resultStatus" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "stage" TEXT,
ADD COLUMN     "startedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "MatchOfficial" ADD COLUMN     "endReason" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "endedById" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "respondedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ASSIGNED';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "matchId" TEXT,
ADD COLUMN     "tournamentId" TEXT;

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "configVersion" INTEGER,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "delegationId" TEXT,
ADD COLUMN     "feePaid" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "institutionId" TEXT,
ADD COLUMN     "late" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "regNumber" TEXT,
ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "seed" INTEGER,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "tournamentId" TEXT,
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "waitlistExpiresAt" TIMESTAMP(3),
ADD COLUMN     "waitlistPriority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "waitlistedAt" TIMESTAMP(3),
ADD COLUMN     "withdrawalReason" TEXT,
ADD COLUMN     "withdrawalRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ScoreEvent" ADD COLUMN     "clockMs" INTEGER,
ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'POINT',
ADD COLUMN     "period" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "reversesId" TEXT,
ADD COLUMN     "seq" INTEGER,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'DEVICE',
ADD COLUMN     "studentId" TEXT;

-- AlterTable
ALTER TABLE "StaffUser" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "institution" TEXT,
ADD COLUMN     "institutionId" TEXT,
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3),
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusChangedById" TEXT,
ADD COLUMN     "statusReason" TEXT;

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "accountStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "accountStatusReason" TEXT,
ADD COLUMN     "aiuCheckedAt" TIMESTAMP(3),
ADD COLUMN     "aiuCheckedBy" TEXT,
ADD COLUMN     "aiuStudentId" TEXT,
ADD COLUMN     "institutionId" TEXT,
ADD COLUMN     "nsrsId" TEXT,
ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "coachName" TEXT,
ADD COLUMN     "configVersion" INTEGER,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "delegationId" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "eliminatedAt" TIMESTAMP(3),
ADD COLUMN     "eliminatedReason" TEXT,
ADD COLUMN     "group" TEXT,
ADD COLUMN     "institutionId" TEXT,
ADD COLUMN     "late" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "logoKey" TEXT,
ADD COLUMN     "logoMime" TEXT,
ADD COLUMN     "managerId" TEXT,
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "regNumber" TEXT,
ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "seed" INTEGER,
ADD COLUMN     "squadApprovedAt" TIMESTAMP(3),
ADD COLUMN     "squadApprovedById" TEXT,
ADD COLUMN     "squadCorrection" TEXT,
ADD COLUMN     "squadCorrectionDeadline" TIMESTAMP(3),
ADD COLUMN     "squadLockedById" TEXT,
ADD COLUMN     "squadReviewNeeded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "squadReviewReason" TEXT,
ADD COLUMN     "squadStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED',
ADD COLUMN     "squadSubmittedAt" TIMESTAMP(3),
ADD COLUMN     "squadVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'APPROVED',
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "tournamentId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "viceCaptainId" TEXT,
ADD COLUMN     "waitlistExpiresAt" TIMESTAMP(3),
ADD COLUMN     "waitlistPriority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "waitlistedAt" TIMESTAMP(3),
ADD COLUMN     "withdrawalReason" TEXT,
ADD COLUMN     "withdrawalRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "addedById" TEXT,
ADD COLUMN     "position" TEXT,
ADD COLUMN     "role" TEXT NOT NULL DEFAULT 'PLAYER',
ADD COLUMN     "squadRole" TEXT NOT NULL DEFAULT 'SQUAD';

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "ageCutoffDate" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "bannerKey" TEXT,
ADD COLUMN     "bannerMime" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "category" TEXT,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "competitionType" TEXT,
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "completedById" TEXT,
ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactName" TEXT,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "disqualificationRules" TEXT,
ADD COLUMN     "edition" TEXT,
ADD COLUMN     "emergencyInfo" TEXT,
ADD COLUMN     "entryFee" INTEGER,
ADD COLUMN     "formatSummary" TEXT,
ADD COLUMN     "governingBody" TEXT,
ADD COLUMN     "hasRegistration" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "hostInstitution" TEXT,
ADD COLUMN     "hostInstitutionId" TEXT,
ADD COLUMN     "logoKey" TEXT,
ADD COLUMN     "logoMime" TEXT,
ADD COLUMN     "organisingCommittee" TEXT,
ADD COLUMN     "participantLimit" INTEGER,
ADD COLUMN     "postponementState" TEXT,
ADD COLUMN     "registrationSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "requiredDocs" TEXT,
ADD COLUMN     "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "resumeStatus" TEXT,
ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "rulesText" TEXT,
ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'INTERNAL',
ADD COLUMN     "shortName" TEXT,
ADD COLUMN     "sponsorsText" TEXT,
ADD COLUMN     "teamLimit" INTEGER,
ADD COLUMN     "termsText" TEXT,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
ADD COLUMN     "venueText" TEXT,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'PUBLIC',
ADD COLUMN     "withdrawalPolicy" TEXT,
ADD COLUMN     "wizardStep" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Venue" ADD COLUMN     "capacity" INTEGER,
ADD COLUMN     "closesAt" TEXT,
ADD COLUMN     "opensAt" TEXT,
ADD COLUMN     "sports" TEXT,
ADD COLUMN     "type" TEXT;

-- CreateTable
CREATE TABLE "AnnouncementRevision" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnouncementRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentSlug" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentSlug_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentStatusChange" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT,
    "skipped" BOOLEAN NOT NULL DEFAULT false,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "actorRole" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentStatusChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleChange" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "before" TEXT NOT NULL,
    "after" TEXT NOT NULL,
    "reason" TEXT,
    "affected" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VenueUnavailability" (
    "id" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "courtId" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VenueUnavailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentStaff" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "courtId" TEXT,
    "assignedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentStaff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationHistory" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "fromStatus" TEXT NOT NULL,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT,
    "notes" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "actorType" TEXT NOT NULL DEFAULT 'STAFF',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationDecision" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "notes" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplacementRequest" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "outStudentId" TEXT NOT NULL,
    "inStudentId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "reasonCategory" TEXT NOT NULL DEFAULT 'OTHER',
    "requestedById" TEXT,
    "documentId" TEXT,
    "squadStatusAtRequest" TEXT,
    "infoRequest" TEXT,
    "respondedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "requestedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplacementRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dispute" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "raisedBy" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "requesterType" TEXT,
    "requesterTeamId" TEXT,
    "requesterStudentId" TEXT,
    "requesterStaffId" TEXT,
    "description" TEXT,
    "evidenceKey" TEXT,
    "evidenceMime" TEXT,
    "assignedReviewerId" TEXT,
    "infoRequest" TEXT,
    "infoResponse" TEXT,
    "decisionReason" TEXT,
    "history" TEXT NOT NULL DEFAULT '[]',
    "resolution" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Dispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attendance" (
    "id" TEXT NOT NULL,
    "matchId" TEXT,
    "tournamentId" TEXT,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "equipmentOk" BOOLEAN,
    "eligibilityRechecked" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "checkedById" TEXT NOT NULL,
    "checkedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoringDevice" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "label" TEXT,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoringDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncBatch" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "received" INTEGER NOT NULL,
    "accepted" INTEGER NOT NULL,
    "duplicates" INTEGER NOT NULL,
    "conflicts" INTEGER NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VenueKey" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VenueKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoleAssignment" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "scopeType" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL,
    "tournamentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "assignedById" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    "note" TEXT,
    "legacyId" TEXT,

    CONSTRAINT "RoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountStatusChange" (
    "id" TEXT NOT NULL,
    "accountType" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountStatusChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthToken" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Institution" (
    "id" TEXT NOT NULL,
    "officialName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "shortName" TEXT,
    "type" TEXT NOT NULL,
    "parentId" TEXT,
    "website" TEXT,
    "officialEmail" TEXT,
    "officialPhone" TEXT,
    "country" TEXT NOT NULL DEFAULT 'India',
    "state" TEXT,
    "city" TEXT,
    "address" TEXT,
    "postalCode" TEXT,
    "sportsDeptName" TEXT,
    "sportsDeptEmail" TEXT,
    "sportsDeptPhone" TEXT,
    "sportsHeadName" TEXT,
    "sportsCoordinatorName" TEXT,
    "contactPersonName" TEXT,
    "contactPersonEmail" TEXT,
    "contactPersonPhone" TEXT,
    "externalCodes" TEXT,
    "logoDocumentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "statusReason" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "verificationMethod" TEXT,
    "verificationNotes" TEXT,
    "mergedIntoId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Institution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionAlias" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstitutionAlias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionEvent" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "institutionId" TEXT,
    "tournamentId" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "reason" TEXT,
    "details" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstitutionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionRepresentative" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "repType" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "officialEmail" TEXT NOT NULL,
    "phone" TEXT,
    "authorizationInfo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "requestNote" TEXT,
    "submittedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "roleAssignmentId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstitutionRepresentative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionDocument" (
    "id" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "representativeId" TEXT,
    "delegationId" TEXT,
    "invitationId" TEXT,
    "type" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "replacesId" TEXT,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstitutionDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentInvitation" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'INVITED',
    "message" TEXT,
    "deadline" TIMESTAMP(3),
    "invitedById" TEXT NOT NULL,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "respondedById" TEXT,
    "responseNote" TEXT,
    "sendCount" INTEGER NOT NULL DEFAULT 1,
    "lastSentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailStatus" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',

    CONSTRAINT "TournamentInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Delegation" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "invitationId" TEXT,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REGISTRATION_IN_PROGRESS',
    "leadStaffId" TEXT NOT NULL,
    "contactName" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "plannedParticipants" INTEGER,
    "notes" TEXT,
    "declarationAcceptedAt" TIMESTAMP(3),
    "declarationAcceptedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "submittedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Delegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DelegationEvent" (
    "id" TEXT NOT NULL,
    "delegationId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DelegationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DelegationManager" (
    "id" TEXT NOT NULL,
    "delegationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "staffId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DelegationManager_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionMerge" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "moved" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstitutionMerge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstitutionNameMapping" (
    "id" TEXT NOT NULL,
    "sourceText" TEXT NOT NULL,
    "normalizedText" TEXT NOT NULL,
    "sources" TEXT NOT NULL,
    "recordCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UNRESOLVED',
    "suggestions" TEXT,
    "institutionId" TEXT,
    "applied" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstitutionNameMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentSport" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "sportId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentSport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentVenue" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "venueId" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "details" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedReason" TEXT,

    CONSTRAINT "TournamentVenue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentActivity" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "field" TEXT,
    "oldValue" TEXT,
    "newValue" TEXT,
    "reason" TEXT,
    "notes" TEXT,
    "details" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentPostponement" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "previousStartDate" TEXT,
    "previousEndDate" TEXT,
    "previousRegOpensAt" TIMESTAMP(3),
    "previousRegClosesAt" TIMESTAMP(3),
    "newStartDate" TEXT,
    "newEndDate" TEXT,
    "newRegClosesAt" TIMESTAMP(3),
    "state" TEXT NOT NULL,
    "venueAffected" BOOLEAN NOT NULL DEFAULT false,
    "registrationChanges" BOOLEAN NOT NULL DEFAULT false,
    "invitationsAffected" BOOLEAN NOT NULL DEFAULT false,
    "delegationsAffected" BOOLEAN NOT NULL DEFAULT false,
    "fixturesAffected" BOOLEAN NOT NULL DEFAULT false,
    "affected" TEXT,
    "notes" TEXT,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,

    CONSTRAINT "TournamentPostponement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentReview" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "reviewerId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "comments" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "TournamentReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentSettings" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "participation" TEXT NOT NULL DEFAULT '{}',
    "host" TEXT NOT NULL DEFAULT '{}',
    "registration" TEXT NOT NULL DEFAULT '{}',
    "teams" TEXT NOT NULL DEFAULT '{}',
    "competition" TEXT NOT NULL DEFAULT '{}',
    "matchOps" TEXT NOT NULL DEFAULT '{}',
    "publicPortal" TEXT NOT NULL DEFAULT '{}',
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "publishedVersion" INTEGER,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TournamentSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoverningBody" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT,
    "orgType" TEXT NOT NULL,
    "website" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GoverningBody_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentGoverningBody" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "governingBodyId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'PRIMARY',
    "reference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentGoverningBody_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rulebook" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "governingBodyId" TEXT,
    "sportId" TEXT,
    "competitionType" TEXT,
    "edition" TEXT,
    "version" TEXT NOT NULL,
    "effectiveDate" TEXT,
    "expiryDate" TEXT,
    "sourceUrl" TEXT,
    "documentType" TEXT NOT NULL DEFAULT 'OFFICIAL_RULEBOOK',
    "fileKey" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "fileSize" INTEGER,
    "fileSha256" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "applicability" TEXT,
    "notes" TEXT,
    "previousVersionId" TEXT,
    "supersededById" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Rulebook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentRulebook" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "rulebookId" TEXT NOT NULL,
    "sportId" TEXT,
    "snapshotTitle" TEXT NOT NULL,
    "snapshotVersion" TEXT NOT NULL,
    "snapshotEdition" TEXT,
    "snapshotSha256" TEXT,
    "snapshotStatus" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "attachedById" TEXT NOT NULL,
    "attachedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detachedAt" TIMESTAMP(3),
    "detachedReason" TEXT,

    CONSTRAINT "TournamentRulebook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentRule" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "rulebookId" TEXT,
    "rulebookSection" TEXT,
    "sportId" TEXT,
    "eventId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TournamentRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentCriterion" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "params" TEXT NOT NULL DEFAULT '{}',
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "validationMethod" TEXT NOT NULL,
    "evidence" TEXT,
    "verifier" TEXT NOT NULL,
    "participantCategory" TEXT NOT NULL DEFAULT 'ALL',
    "sportId" TEXT,
    "eventId" TEXT,
    "failureHandling" TEXT NOT NULL DEFAULT 'BLOCK',
    "ruleSource" TEXT,
    "rulebookId" TEXT,
    "needsConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TournamentCriterion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentRequirement" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "docType" TEXT,
    "appliesTo" TEXT NOT NULL DEFAULT 'PARTICIPANT',
    "participantCategory" TEXT NOT NULL DEFAULT 'ALL',
    "sportId" TEXT,
    "eventId" TEXT,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "deadline" TIMESTAMP(3),
    "formats" TEXT,
    "verification" TEXT NOT NULL DEFAULT 'CHECK',
    "ruleSource" TEXT,
    "version" TEXT,
    "needsConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TournamentRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentDeadline" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "eventId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TournamentDeadline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentInstitutionRole" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentInstitutionRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentConfigRevision" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "snapshot" TEXT NOT NULL,
    "changes" TEXT,
    "reason" TEXT,
    "impact" TEXT,
    "comments" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentConfigRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationFormField" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "fieldType" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "options" TEXT NOT NULL DEFAULT '[]',
    "validation" TEXT NOT NULL DEFAULT '{}',
    "appliesTo" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
    "sportId" TEXT,
    "eventId" TEXT,
    "gender" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "visibility" TEXT NOT NULL DEFAULT 'APPLICANT',
    "lockedAfterSubmit" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RegistrationFormField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationResponse" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "fieldId" TEXT NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationSubmission" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "snapshot" TEXT NOT NULL,
    "submittedById" TEXT,
    "submittedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationReview" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "stage" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "notes" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationCorrection" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "fields" TEXT NOT NULL DEFAULT '[]',
    "documents" TEXT NOT NULL DEFAULT '[]',
    "message" TEXT NOT NULL,
    "deadline" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "requestedById" TEXT NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "response" TEXT,
    "respondedAt" TIMESTAMP(3),
    "respondedByName" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationDocument" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "requirementId" TEXT,
    "fieldKey" TEXT,
    "label" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "uploadedById" TEXT,
    "uploadedByType" TEXT NOT NULL,
    "uploadedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistrationDeclaration" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT,
    "teamId" TEXT,
    "requirementId" TEXT,
    "fieldKey" TEXT,
    "text" TEXT NOT NULL,
    "acceptedById" TEXT,
    "acceptedByType" TEXT NOT NULL,
    "acceptedByName" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationDeclaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffNotification" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "tournamentId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dedupeKey" TEXT,

    CONSTRAINT "StaffNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationCase" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "institutionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "eligibility" TEXT NOT NULL DEFAULT 'PENDING',
    "reasons" TEXT NOT NULL DEFAULT '[]',
    "configVersion" INTEGER,
    "ruleSnapshot" TEXT NOT NULL DEFAULT '{}',
    "needsReverification" BOOLEAN NOT NULL DEFAULT false,
    "reverifyReason" TEXT,
    "exemptReason" TEXT,
    "exemptById" TEXT,
    "assignedToId" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "evaluatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationRequirement" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "category" TEXT,
    "method" TEXT NOT NULL,
    "verifier" TEXT,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "eventId" TEXT,
    "failureHandling" TEXT NOT NULL DEFAULT 'BLOCK',
    "ruleSource" TEXT,
    "definition" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
    "detail" TEXT,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "addedInVersion" INTEGER,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationReview" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "requirementId" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "method" TEXT,
    "comments" TEXT,
    "evidence" TEXT NOT NULL DEFAULT '[]',
    "configVersion" INTEGER,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationAppeal" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "requirementId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "reason" TEXT NOT NULL,
    "documentId" TEXT,
    "raisedById" TEXT NOT NULL,
    "raisedByType" TEXT NOT NULL,
    "raisedByName" TEXT NOT NULL,
    "appealedDecisionById" TEXT,
    "assignedToId" TEXT,
    "decisionReason" TEXT,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SquadEvent" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT,
    "studentId" TEXT,
    "details" TEXT NOT NULL DEFAULT '{}',
    "reason" TEXT,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SquadEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SquadVersion" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "snapshot" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SquadVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Draw" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "method" TEXT NOT NULL,
    "rngSeed" TEXT,
    "format" TEXT NOT NULL,
    "config" TEXT NOT NULL,
    "entrants" TEXT NOT NULL,
    "excluded" TEXT NOT NULL DEFAULT '[]',
    "notes" TEXT NOT NULL DEFAULT '[]',
    "fixtures" TEXT,
    "reason" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "lockedById" TEXT,
    "lockedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "publishedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "Draw_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReadinessOverride" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "entrantKey" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "problems" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokedReason" TEXT,

    CONSTRAINT "ReadinessOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Heat" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "drawId" TEXT,
    "division" TEXT,
    "round" INTEGER NOT NULL DEFAULT 1,
    "roundLabel" TEXT NOT NULL DEFAULT 'Heats',
    "number" INTEGER NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "courtId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Heat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HeatLane" (
    "id" TEXT NOT NULL,
    "heatId" TEXT NOT NULL,
    "lane" INTEGER NOT NULL,
    "studentId" TEXT,
    "teamId" TEXT,
    "name" TEXT NOT NULL,

    CONSTRAINT "HeatLane_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchStatusChange" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'WEB',
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchStatusChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchTeamSheet" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "captainId" TEXT,
    "viceCaptainId" TEXT,
    "managerName" TEXT,
    "teamOfficial" TEXT,
    "notes" TEXT,
    "submittedById" TEXT NOT NULL,
    "submittedByName" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,

    CONSTRAINT "MatchTeamSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchTeamSheetPlayer" (
    "id" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "shirt" INTEGER,
    "position" TEXT,

    CONSTRAINT "MatchTeamSheetPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchSubstitution" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "clientEventId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "outStudentId" TEXT NOT NULL,
    "inStudentId" TEXT NOT NULL,
    "period" TEXT,
    "clockMs" INTEGER,
    "kind" TEXT NOT NULL DEFAULT 'REGULAR',
    "reason" TEXT,
    "authorizedById" TEXT,
    "recordedById" TEXT NOT NULL,
    "recordedByName" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchSubstitution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchIncident" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "clientEventId" TEXT,
    "type" TEXT NOT NULL,
    "side" TEXT,
    "teamId" TEXT,
    "studentId" TEXT,
    "period" TEXT,
    "clockMs" INTEGER,
    "description" TEXT NOT NULL,
    "sensitive" BOOLEAN NOT NULL DEFAULT false,
    "documentKey" TEXT,
    "documentMime" TEXT,
    "recordedById" TEXT NOT NULL,
    "recordedByName" TEXT NOT NULL,
    "officialId" TEXT,
    "reviewStatus" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchResult" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "resultType" TEXT NOT NULL,
    "homeScore" INTEGER,
    "awayScore" INTEGER,
    "homeTiebreak" INTEGER,
    "awayTiebreak" INTEGER,
    "winner" TEXT,
    "summary" TEXT,
    "notes" TEXT,
    "incidentIds" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "submittedById" TEXT NOT NULL,
    "submittedByName" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedByName" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "finalizedById" TEXT,
    "finalizedAt" TIMESTAMP(3),

    CONSTRAINT "MatchResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultCorrection" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "proposal" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "requestedById" TEXT NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "ResultCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncConflict" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "clientEventId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "serverState" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedByName" TEXT,
    "resolution" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncConflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnnouncementRevision_announcementId_createdAt_idx" ON "AnnouncementRevision"("announcementId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentSlug_slug_key" ON "TournamentSlug"("slug");

-- CreateIndex
CREATE INDEX "TournamentSlug_tournamentId_idx" ON "TournamentSlug"("tournamentId");

-- CreateIndex
CREATE INDEX "TournamentStatusChange_tournamentId_createdAt_idx" ON "TournamentStatusChange"("tournamentId", "createdAt");

-- CreateIndex
CREATE INDEX "ScheduleChange_matchId_createdAt_idx" ON "ScheduleChange"("matchId", "createdAt");

-- CreateIndex
CREATE INDEX "VenueUnavailability_venueId_startsAt_idx" ON "VenueUnavailability"("venueId", "startsAt");

-- CreateIndex
CREATE INDEX "TournamentStaff_staffId_idx" ON "TournamentStaff"("staffId");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentStaff_tournamentId_staffId_role_key" ON "TournamentStaff"("tournamentId", "staffId", "role");

-- CreateIndex
CREATE INDEX "RegistrationHistory_registrationId_idx" ON "RegistrationHistory"("registrationId");

-- CreateIndex
CREATE INDEX "RegistrationHistory_teamId_idx" ON "RegistrationHistory"("teamId");

-- CreateIndex
CREATE INDEX "VerificationDecision_studentId_item_createdAt_idx" ON "VerificationDecision"("studentId", "item", "createdAt");

-- CreateIndex
CREATE INDEX "ReplacementRequest_teamId_idx" ON "ReplacementRequest"("teamId");

-- CreateIndex
CREATE INDEX "Dispute_matchId_idx" ON "Dispute"("matchId");

-- CreateIndex
CREATE INDEX "Attendance_matchId_idx" ON "Attendance"("matchId");

-- CreateIndex
CREATE INDEX "Attendance_subjectType_subjectId_idx" ON "Attendance"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "SyncBatch_matchId_idx" ON "SyncBatch"("matchId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_notificationId_idx" ON "NotificationDelivery"("notificationId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_idx" ON "NotificationDelivery"("status");

-- CreateIndex
CREATE UNIQUE INDEX "VenueKey_keyHash_key" ON "VenueKey"("keyHash");

-- CreateIndex
CREATE INDEX "VenueKey_tournamentId_idx" ON "VenueKey"("tournamentId");

-- CreateIndex
CREATE UNIQUE INDEX "RoleAssignment_legacyId_key" ON "RoleAssignment"("legacyId");

-- CreateIndex
CREATE INDEX "RoleAssignment_staffId_status_idx" ON "RoleAssignment"("staffId", "status");

-- CreateIndex
CREATE INDEX "RoleAssignment_tournamentId_status_idx" ON "RoleAssignment"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "RoleAssignment_scopeType_scopeId_idx" ON "RoleAssignment"("scopeType", "scopeId");

-- CreateIndex
CREATE INDEX "AccountStatusChange_accountType_accountId_createdAt_idx" ON "AccountStatusChange"("accountType", "accountId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuthToken_tokenHash_key" ON "AuthToken"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthToken_staffId_purpose_idx" ON "AuthToken"("staffId", "purpose");

-- CreateIndex
CREATE INDEX "Institution_normalizedName_idx" ON "Institution"("normalizedName");

-- CreateIndex
CREATE INDEX "Institution_status_idx" ON "Institution"("status");

-- CreateIndex
CREATE INDEX "Institution_type_idx" ON "Institution"("type");

-- CreateIndex
CREATE INDEX "Institution_country_state_city_idx" ON "Institution"("country", "state", "city");

-- CreateIndex
CREATE INDEX "Institution_parentId_idx" ON "Institution"("parentId");

-- CreateIndex
CREATE INDEX "InstitutionAlias_normalizedName_idx" ON "InstitutionAlias"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "InstitutionAlias_institutionId_normalizedName_key" ON "InstitutionAlias"("institutionId", "normalizedName");

-- CreateIndex
CREATE INDEX "InstitutionEvent_entityType_entityId_createdAt_idx" ON "InstitutionEvent"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "InstitutionEvent_institutionId_createdAt_idx" ON "InstitutionEvent"("institutionId", "createdAt");

-- CreateIndex
CREATE INDEX "InstitutionEvent_tournamentId_createdAt_idx" ON "InstitutionEvent"("tournamentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InstitutionRepresentative_roleAssignmentId_key" ON "InstitutionRepresentative"("roleAssignmentId");

-- CreateIndex
CREATE INDEX "InstitutionRepresentative_institutionId_status_idx" ON "InstitutionRepresentative"("institutionId", "status");

-- CreateIndex
CREATE INDEX "InstitutionRepresentative_staffId_status_idx" ON "InstitutionRepresentative"("staffId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "InstitutionDocument_storageKey_key" ON "InstitutionDocument"("storageKey");

-- CreateIndex
CREATE INDEX "InstitutionDocument_institutionId_type_idx" ON "InstitutionDocument"("institutionId", "type");

-- CreateIndex
CREATE INDEX "InstitutionDocument_delegationId_idx" ON "InstitutionDocument"("delegationId");

-- CreateIndex
CREATE INDEX "InstitutionDocument_representativeId_idx" ON "InstitutionDocument"("representativeId");

-- CreateIndex
CREATE INDEX "TournamentInvitation_institutionId_status_idx" ON "TournamentInvitation"("institutionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentInvitation_tournamentId_institutionId_key" ON "TournamentInvitation"("tournamentId", "institutionId");

-- CreateIndex
CREATE INDEX "Delegation_institutionId_status_idx" ON "Delegation"("institutionId", "status");

-- CreateIndex
CREATE INDEX "Delegation_tournamentId_status_idx" ON "Delegation"("tournamentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Delegation_tournamentId_institutionId_key" ON "Delegation"("tournamentId", "institutionId");

-- CreateIndex
CREATE UNIQUE INDEX "DelegationEvent_delegationId_eventId_key" ON "DelegationEvent"("delegationId", "eventId");

-- CreateIndex
CREATE INDEX "DelegationManager_delegationId_idx" ON "DelegationManager"("delegationId");

-- CreateIndex
CREATE INDEX "InstitutionMerge_sourceId_idx" ON "InstitutionMerge"("sourceId");

-- CreateIndex
CREATE INDEX "InstitutionMerge_targetId_idx" ON "InstitutionMerge"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "InstitutionNameMapping_normalizedText_key" ON "InstitutionNameMapping"("normalizedText");

-- CreateIndex
CREATE INDEX "InstitutionNameMapping_status_idx" ON "InstitutionNameMapping"("status");

-- CreateIndex
CREATE INDEX "TournamentSport_sportId_idx" ON "TournamentSport"("sportId");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentSport_tournamentId_sportId_key" ON "TournamentSport"("tournamentId", "sportId");

-- CreateIndex
CREATE INDEX "TournamentVenue_venueId_idx" ON "TournamentVenue"("venueId");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentVenue_tournamentId_venueId_key" ON "TournamentVenue"("tournamentId", "venueId");

-- CreateIndex
CREATE INDEX "TournamentActivity_tournamentId_createdAt_idx" ON "TournamentActivity"("tournamentId", "createdAt");

-- CreateIndex
CREATE INDEX "TournamentActivity_tournamentId_category_idx" ON "TournamentActivity"("tournamentId", "category");

-- CreateIndex
CREATE INDEX "TournamentPostponement_tournamentId_createdAt_idx" ON "TournamentPostponement"("tournamentId", "createdAt");

-- CreateIndex
CREATE INDEX "TournamentReview_tournamentId_submittedAt_idx" ON "TournamentReview"("tournamentId", "submittedAt");

-- CreateIndex
CREATE INDEX "TournamentReview_status_idx" ON "TournamentReview"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentSettings_tournamentId_key" ON "TournamentSettings"("tournamentId");

-- CreateIndex
CREATE UNIQUE INDEX "GoverningBody_name_key" ON "GoverningBody"("name");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentGoverningBody_tournamentId_governingBodyId_key" ON "TournamentGoverningBody"("tournamentId", "governingBodyId");

-- CreateIndex
CREATE UNIQUE INDEX "Rulebook_fileKey_key" ON "Rulebook"("fileKey");

-- CreateIndex
CREATE INDEX "Rulebook_governingBodyId_idx" ON "Rulebook"("governingBodyId");

-- CreateIndex
CREATE INDEX "Rulebook_status_idx" ON "Rulebook"("status");

-- CreateIndex
CREATE INDEX "TournamentRulebook_tournamentId_idx" ON "TournamentRulebook"("tournamentId");

-- CreateIndex
CREATE INDEX "TournamentRule_tournamentId_active_sortOrder_idx" ON "TournamentRule"("tournamentId", "active", "sortOrder");

-- CreateIndex
CREATE INDEX "TournamentCriterion_tournamentId_active_idx" ON "TournamentCriterion"("tournamentId", "active");

-- CreateIndex
CREATE INDEX "TournamentRequirement_tournamentId_active_idx" ON "TournamentRequirement"("tournamentId", "active");

-- CreateIndex
CREATE INDEX "TournamentDeadline_tournamentId_kind_idx" ON "TournamentDeadline"("tournamentId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentInstitutionRole_tournamentId_institutionId_role_key" ON "TournamentInstitutionRole"("tournamentId", "institutionId", "role");

-- CreateIndex
CREATE INDEX "TournamentConfigRevision_tournamentId_createdAt_idx" ON "TournamentConfigRevision"("tournamentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentConfigRevision_tournamentId_version_kind_key" ON "TournamentConfigRevision"("tournamentId", "version", "kind");

-- CreateIndex
CREATE INDEX "RegistrationFormField_tournamentId_active_sortOrder_idx" ON "RegistrationFormField"("tournamentId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationFormField_tournamentId_key_key" ON "RegistrationFormField"("tournamentId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationResponse_registrationId_fieldId_key" ON "RegistrationResponse"("registrationId", "fieldId");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationResponse_teamId_fieldId_key" ON "RegistrationResponse"("teamId", "fieldId");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationSubmission_registrationId_version_key" ON "RegistrationSubmission"("registrationId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationSubmission_teamId_version_key" ON "RegistrationSubmission"("teamId", "version");

-- CreateIndex
CREATE INDEX "RegistrationReview_registrationId_createdAt_idx" ON "RegistrationReview"("registrationId", "createdAt");

-- CreateIndex
CREATE INDEX "RegistrationReview_teamId_createdAt_idx" ON "RegistrationReview"("teamId", "createdAt");

-- CreateIndex
CREATE INDEX "RegistrationCorrection_registrationId_status_idx" ON "RegistrationCorrection"("registrationId", "status");

-- CreateIndex
CREATE INDEX "RegistrationCorrection_teamId_status_idx" ON "RegistrationCorrection"("teamId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationDocument_storageKey_key" ON "RegistrationDocument"("storageKey");

-- CreateIndex
CREATE INDEX "RegistrationDocument_registrationId_status_idx" ON "RegistrationDocument"("registrationId", "status");

-- CreateIndex
CREATE INDEX "RegistrationDocument_teamId_status_idx" ON "RegistrationDocument"("teamId", "status");

-- CreateIndex
CREATE INDEX "RegistrationDeclaration_registrationId_idx" ON "RegistrationDeclaration"("registrationId");

-- CreateIndex
CREATE INDEX "RegistrationDeclaration_teamId_idx" ON "RegistrationDeclaration"("teamId");

-- CreateIndex
CREATE INDEX "StaffNotification_staffId_createdAt_idx" ON "StaffNotification"("staffId", "createdAt");

-- CreateIndex
CREATE INDEX "StaffNotification_staffId_dedupeKey_idx" ON "StaffNotification"("staffId", "dedupeKey");

-- CreateIndex
CREATE INDEX "VerificationCase_tournamentId_eligibility_idx" ON "VerificationCase"("tournamentId", "eligibility");

-- CreateIndex
CREATE INDEX "VerificationCase_tournamentId_status_idx" ON "VerificationCase"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "VerificationCase_institutionId_idx" ON "VerificationCase"("institutionId");

-- CreateIndex
CREATE INDEX "VerificationCase_assignedToId_idx" ON "VerificationCase"("assignedToId");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationCase_tournamentId_studentId_key" ON "VerificationCase"("tournamentId", "studentId");

-- CreateIndex
CREATE INDEX "VerificationRequirement_caseId_status_idx" ON "VerificationRequirement"("caseId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationRequirement_caseId_key_key" ON "VerificationRequirement"("caseId", "key");

-- CreateIndex
CREATE INDEX "VerificationReview_caseId_createdAt_idx" ON "VerificationReview"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "VerificationReview_requirementId_idx" ON "VerificationReview"("requirementId");

-- CreateIndex
CREATE INDEX "VerificationAppeal_caseId_status_idx" ON "VerificationAppeal"("caseId", "status");

-- CreateIndex
CREATE INDEX "SquadEvent_teamId_createdAt_idx" ON "SquadEvent"("teamId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SquadVersion_teamId_version_key" ON "SquadVersion"("teamId", "version");

-- CreateIndex
CREATE INDEX "Draw_eventId_status_idx" ON "Draw"("eventId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Draw_eventId_version_key" ON "Draw"("eventId", "version");

-- CreateIndex
CREATE INDEX "ReadinessOverride_eventId_entrantKey_idx" ON "ReadinessOverride"("eventId", "entrantKey");

-- CreateIndex
CREATE INDEX "Heat_drawId_idx" ON "Heat"("drawId");

-- CreateIndex
CREATE UNIQUE INDEX "Heat_eventId_division_round_number_key" ON "Heat"("eventId", "division", "round", "number");

-- CreateIndex
CREATE UNIQUE INDEX "HeatLane_heatId_lane_key" ON "HeatLane"("heatId", "lane");

-- CreateIndex
CREATE INDEX "MatchStatusChange_matchId_createdAt_idx" ON "MatchStatusChange"("matchId", "createdAt");

-- CreateIndex
CREATE INDEX "MatchTeamSheet_matchId_teamId_idx" ON "MatchTeamSheet"("matchId", "teamId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchTeamSheet_matchId_teamId_version_key" ON "MatchTeamSheet"("matchId", "teamId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "MatchTeamSheetPlayer_sheetId_studentId_key" ON "MatchTeamSheetPlayer"("sheetId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchSubstitution_clientEventId_key" ON "MatchSubstitution"("clientEventId");

-- CreateIndex
CREATE INDEX "MatchSubstitution_matchId_idx" ON "MatchSubstitution"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchIncident_clientEventId_key" ON "MatchIncident"("clientEventId");

-- CreateIndex
CREATE INDEX "MatchIncident_matchId_idx" ON "MatchIncident"("matchId");

-- CreateIndex
CREATE INDEX "MatchResult_matchId_status_idx" ON "MatchResult"("matchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MatchResult_matchId_version_key" ON "MatchResult"("matchId", "version");

-- CreateIndex
CREATE INDEX "ResultCorrection_matchId_idx" ON "ResultCorrection"("matchId");

-- CreateIndex
CREATE INDEX "SyncConflict_status_createdAt_idx" ON "SyncConflict"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncConflict_matchId_clientEventId_key" ON "SyncConflict"("matchId", "clientEventId");

-- CreateIndex
CREATE INDEX "Announcement_tournamentId_status_idx" ON "Announcement"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "Match_drawId_idx" ON "Match"("drawId");

-- CreateIndex
CREATE UNIQUE INDEX "Registration_regNumber_key" ON "Registration"("regNumber");

-- CreateIndex
CREATE INDEX "Registration_tournamentId_status_idx" ON "Registration"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "Registration_institutionId_idx" ON "Registration"("institutionId");

-- CreateIndex
CREATE INDEX "Registration_delegationId_idx" ON "Registration"("delegationId");

-- CreateIndex
CREATE UNIQUE INDEX "Team_regNumber_key" ON "Team"("regNumber");

-- CreateIndex
CREATE INDEX "Team_tournamentId_status_idx" ON "Team"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "Team_institutionId_idx" ON "Team"("institutionId");

-- CreateIndex
CREATE INDEX "Team_delegationId_idx" ON "Team"("delegationId");

-- CreateIndex
CREATE UNIQUE INDEX "Tournament_code_key" ON "Tournament"("code");

-- CreateIndex
CREATE INDEX "Tournament_season_idx" ON "Tournament"("season");

-- CreateIndex
CREATE INDEX "Tournament_scope_idx" ON "Tournament"("scope");

-- CreateIndex
CREATE INDEX "Tournament_hostInstitutionId_idx" ON "Tournament"("hostInstitutionId");

-- CreateIndex
CREATE INDEX "Tournament_startDate_idx" ON "Tournament"("startDate");

-- AddForeignKey
ALTER TABLE "StaffUser" ADD CONSTRAINT "StaffUser_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_drawId_fkey" FOREIGN KEY ("drawId") REFERENCES "Draw"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRevision" ADD CONSTRAINT "AnnouncementRevision_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentSlug" ADD CONSTRAINT "TournamentSlug_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_hostInstitutionId_fkey" FOREIGN KEY ("hostInstitutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentStatusChange" ADD CONSTRAINT "TournamentStatusChange_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VenueUnavailability" ADD CONSTRAINT "VenueUnavailability_venueId_fkey" FOREIGN KEY ("venueId") REFERENCES "Venue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentStaff" ADD CONSTRAINT "TournamentStaff_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentStaff" ADD CONSTRAINT "TournamentStaff_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplacementRequest" ADD CONSTRAINT "ReplacementRequest_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Institution" ADD CONSTRAINT "Institution_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstitutionAlias" ADD CONSTRAINT "InstitutionAlias_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstitutionRepresentative" ADD CONSTRAINT "InstitutionRepresentative_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstitutionDocument" ADD CONSTRAINT "InstitutionDocument_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstitutionDocument" ADD CONSTRAINT "InstitutionDocument_representativeId_fkey" FOREIGN KEY ("representativeId") REFERENCES "InstitutionRepresentative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstitutionDocument" ADD CONSTRAINT "InstitutionDocument_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentInvitation" ADD CONSTRAINT "TournamentInvitation_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentInvitation" ADD CONSTRAINT "TournamentInvitation_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DelegationEvent" ADD CONSTRAINT "DelegationEvent_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DelegationManager" ADD CONSTRAINT "DelegationManager_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentSport" ADD CONSTRAINT "TournamentSport_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentVenue" ADD CONSTRAINT "TournamentVenue_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentActivity" ADD CONSTRAINT "TournamentActivity_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentPostponement" ADD CONSTRAINT "TournamentPostponement_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentReview" ADD CONSTRAINT "TournamentReview_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentSettings" ADD CONSTRAINT "TournamentSettings_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentGoverningBody" ADD CONSTRAINT "TournamentGoverningBody_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentGoverningBody" ADD CONSTRAINT "TournamentGoverningBody_governingBodyId_fkey" FOREIGN KEY ("governingBodyId") REFERENCES "GoverningBody"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rulebook" ADD CONSTRAINT "Rulebook_governingBodyId_fkey" FOREIGN KEY ("governingBodyId") REFERENCES "GoverningBody"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRulebook" ADD CONSTRAINT "TournamentRulebook_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRulebook" ADD CONSTRAINT "TournamentRulebook_rulebookId_fkey" FOREIGN KEY ("rulebookId") REFERENCES "Rulebook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRule" ADD CONSTRAINT "TournamentRule_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRule" ADD CONSTRAINT "TournamentRule_rulebookId_fkey" FOREIGN KEY ("rulebookId") REFERENCES "Rulebook"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentCriterion" ADD CONSTRAINT "TournamentCriterion_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentRequirement" ADD CONSTRAINT "TournamentRequirement_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentDeadline" ADD CONSTRAINT "TournamentDeadline_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentInstitutionRole" ADD CONSTRAINT "TournamentInstitutionRole_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentConfigRevision" ADD CONSTRAINT "TournamentConfigRevision_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationFormField" ADD CONSTRAINT "RegistrationFormField_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationCase" ADD CONSTRAINT "VerificationCase_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationCase" ADD CONSTRAINT "VerificationCase_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationRequirement" ADD CONSTRAINT "VerificationRequirement_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "VerificationCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationReview" ADD CONSTRAINT "VerificationReview_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "VerificationCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationAppeal" ADD CONSTRAINT "VerificationAppeal_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "VerificationCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SquadEvent" ADD CONSTRAINT "SquadEvent_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SquadVersion" ADD CONSTRAINT "SquadVersion_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Draw" ADD CONSTRAINT "Draw_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReadinessOverride" ADD CONSTRAINT "ReadinessOverride_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Heat" ADD CONSTRAINT "Heat_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Heat" ADD CONSTRAINT "Heat_drawId_fkey" FOREIGN KEY ("drawId") REFERENCES "Draw"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HeatLane" ADD CONSTRAINT "HeatLane_heatId_fkey" FOREIGN KEY ("heatId") REFERENCES "Heat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchStatusChange" ADD CONSTRAINT "MatchStatusChange_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchTeamSheet" ADD CONSTRAINT "MatchTeamSheet_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchTeamSheetPlayer" ADD CONSTRAINT "MatchTeamSheetPlayer_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "MatchTeamSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchSubstitution" ADD CONSTRAINT "MatchSubstitution_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchIncident" ADD CONSTRAINT "MatchIncident_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchResult" ADD CONSTRAINT "MatchResult_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultCorrection" ADD CONSTRAINT "ResultCorrection_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncConflict" ADD CONSTRAINT "SyncConflict_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

