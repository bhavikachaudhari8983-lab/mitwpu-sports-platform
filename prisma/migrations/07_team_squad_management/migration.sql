-- Part 7: team & squad management. Additive: 2 new tables (SquadEvent, SquadVersion); new nullable / defaulted columns
-- on Team (squad status and history fields, vice-captain, logo, description, re-review flag, elimination), TeamMember
-- (squad role, position) and ReplacementRequest (workflow fields); indexes and foreign keys. The only change to an
-- existing column is the DEFAULT of ReplacementRequest.status for NEW rows (PENDING -> PENDING_REVIEW). Nothing is
-- removed. Run npm run tms:upgrade afterwards to give existing teams a squad status (and a first version when approved).

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "description" TEXT,
ADD COLUMN     "eliminatedAt" TIMESTAMP(3),
ADD COLUMN     "eliminatedReason" TEXT,
ADD COLUMN     "logoKey" TEXT,
ADD COLUMN     "logoMime" TEXT,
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
ADD COLUMN     "viceCaptainId" TEXT;

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "addedById" TEXT,
ADD COLUMN     "position" TEXT,
ADD COLUMN     "squadRole" TEXT NOT NULL DEFAULT 'SQUAD';

-- AlterTable
ALTER TABLE "ReplacementRequest" ADD COLUMN     "documentId" TEXT,
ADD COLUMN     "infoRequest" TEXT,
ADD COLUMN     "reasonCategory" TEXT NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "requestedById" TEXT,
ADD COLUMN     "respondedAt" TIMESTAMP(3),
ADD COLUMN     "squadStatusAtRequest" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "status" SET DEFAULT 'PENDING_REVIEW';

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

-- CreateIndex
CREATE INDEX "SquadEvent_teamId_createdAt_idx" ON "SquadEvent"("teamId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SquadVersion_teamId_version_key" ON "SquadVersion"("teamId", "version");

-- AddForeignKey
ALTER TABLE "SquadEvent" ADD CONSTRAINT "SquadEvent_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SquadVersion" ADD CONSTRAINT "SquadVersion_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

