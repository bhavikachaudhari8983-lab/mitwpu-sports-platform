-- Part 9: Match operations & live scoring.
-- Additive: 8 new tables (MatchStatusChange, MatchTeamSheet, MatchTeamSheetPlayer, MatchSubstitution, MatchIncident,
-- MatchResult, ResultCorrection, SyncConflict) and new nullable / defaulted columns on Match, ScoreEvent,
-- MatchOfficial, Dispute, Notification, StaffNotification and TournamentSettings. Nothing is dropped or renamed.
-- The only ALTER COLUMN changes the DEFAULT of Dispute.status for NEW rows (OPEN → SUBMITTED); existing values are
-- renamed by the data step at the end (OPEN → SUBMITTED, UPHELD → ACCEPTED), as the code reads both.
--
-- Data steps at the end give existing matches their operation status from their current status, so nothing that was
-- live, finished or postponed becomes "Scheduled". `npm run tms:upgrade` does the same (and writes history rows).

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "opStatus" TEXT NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN     "opStatusReason" TEXT,
ADD COLUMN     "reminderSentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ScoreEvent" ADD COLUMN     "clockMs" INTEGER,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'DEVICE',
ADD COLUMN     "studentId" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "dedupeKey" TEXT;

-- AlterTable
ALTER TABLE "MatchOfficial" ADD COLUMN     "endReason" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "endedById" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "respondedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ASSIGNED';

-- AlterTable
ALTER TABLE "Dispute" ADD COLUMN     "assignedReviewerId" TEXT,
ADD COLUMN     "decisionReason" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "evidenceKey" TEXT,
ADD COLUMN     "evidenceMime" TEXT,
ADD COLUMN     "history" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "infoRequest" TEXT,
ADD COLUMN     "infoResponse" TEXT,
ADD COLUMN     "requesterStaffId" TEXT,
ADD COLUMN     "requesterStudentId" TEXT,
ADD COLUMN     "requesterTeamId" TEXT,
ADD COLUMN     "requesterType" TEXT,
ALTER COLUMN "status" SET DEFAULT 'SUBMITTED';

-- AlterTable
ALTER TABLE "TournamentSettings" ADD COLUMN     "matchOps" TEXT NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "StaffNotification" ADD COLUMN     "dedupeKey" TEXT;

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
CREATE INDEX "StaffNotification_staffId_dedupeKey_idx" ON "StaffNotification"("staffId", "dedupeKey");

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


-- Existing matches: operation status from the current status (matches already "SCHEDULED" stay so).
UPDATE "Match" SET "opStatus" = 'IN_PROGRESS' WHERE "status" = 'LIVE';
UPDATE "Match" SET "opStatus" = 'POSTPONED' WHERE "status" = 'POSTPONED';
UPDATE "Match" SET "opStatus" = 'CANCELLED' WHERE "status" = 'CANCELLED';
UPDATE "Match" SET "opStatus" = 'DISPUTED' WHERE "status" IN ('COMPLETED', 'WALKOVER') AND "resultStatus" = 'DISPUTED';
UPDATE "Match" SET "opStatus" = 'RESULT_PENDING_REVIEW' WHERE "status" IN ('COMPLETED', 'WALKOVER') AND "resultStatus" IN ('PENDING_CONFIRMATION', 'UNDER_REVIEW') AND "bye" = false;
UPDATE "Match" SET "opStatus" = 'RESULT_APPROVED' WHERE "status" IN ('COMPLETED', 'WALKOVER') AND "opStatus" = 'SCHEDULED';

-- Older protest statuses.
UPDATE "Dispute" SET "status" = 'SUBMITTED' WHERE "status" = 'OPEN';
UPDATE "Dispute" SET "status" = 'ACCEPTED' WHERE "status" = 'UPHELD';
