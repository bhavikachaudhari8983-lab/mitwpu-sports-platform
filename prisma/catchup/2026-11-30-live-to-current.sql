-- SUPERSEDED by 2026-12-01-live-to-current.sql (this file only reached Part 3). Kept for history; do not run.
-- Live database catch-up, generated 30 Nov 2026 by comparing the LIVE Supabase schema (34 tables, pre-tournament-system)
-- with the current prisma/schema.prisma. ADDITIVE: creates 31 tables, adds 115 columns (new required columns all have
-- defaults), 67 indexes, 30 foreign keys; one existing column becomes optional (Certificate.studentId). No drops, renames
-- or type changes. Afterwards migrations 0_init..3_tournament_lifecycle are marked as applied (see docs/PRODUCTION-MIGRATION-PLAN.md).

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
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "group" TEXT,
ADD COLUMN     "liveState" TEXT,
ADD COLUMN     "loserNextMatchId" TEXT,
ADD COLUMN     "loserNextSide" TEXT,
ADD COLUMN     "matchNumber" INTEGER,
ADD COLUMN     "primaryDeviceId" TEXT,
ADD COLUMN     "refereeNotes" TEXT,
ADD COLUMN     "resultStatus" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "startedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "matchId" TEXT,
ADD COLUMN     "tournamentId" TEXT;

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN     "feePaid" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "regNumber" TEXT,
ADD COLUMN     "seed" INTEGER,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
ADD COLUMN     "statusReason" TEXT;

-- AlterTable
ALTER TABLE "ScoreEvent" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'POINT',
ADD COLUMN     "period" TEXT,
ADD COLUMN     "reversesId" TEXT,
ADD COLUMN     "seq" INTEGER;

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
ALTER TABLE "Team" ADD COLUMN     "coachName" TEXT,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "group" TEXT,
ADD COLUMN     "institutionId" TEXT,
ADD COLUMN     "managerId" TEXT,
ADD COLUMN     "regNumber" TEXT,
ADD COLUMN     "seed" INTEGER,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'APPROVED',
ADD COLUMN     "statusReason" TEXT;

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "role" TEXT NOT NULL DEFAULT 'PLAYER';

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
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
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
    "status" TEXT NOT NULL DEFAULT 'PENDING',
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
    "status" TEXT NOT NULL DEFAULT 'OPEN',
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

-- CreateIndex
CREATE INDEX "TournamentStatusChange_tournamentId_createdAt_idx" ON "TournamentStatusChange"("tournamentId", "createdAt");

-- CreateIndex
CREATE INDEX "ScheduleChange_matchId_createdAt_idx" ON "ScheduleChange"("matchId", "createdAt");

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
CREATE UNIQUE INDEX "Registration_regNumber_key" ON "Registration"("regNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Team_regNumber_key" ON "Team"("regNumber");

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
ALTER TABLE "Team" ADD CONSTRAINT "Team_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_hostInstitutionId_fkey" FOREIGN KEY ("hostInstitutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentStatusChange" ADD CONSTRAINT "TournamentStatusChange_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleChange" ADD CONSTRAINT "ScheduleChange_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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

