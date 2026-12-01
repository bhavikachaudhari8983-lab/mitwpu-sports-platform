-- Part 6: verification & eligibility. Additive only: 4 new tables (VerificationCase, VerificationRequirement,
-- VerificationReview, VerificationAppeal), their indexes and foreign keys, and a nullable RegistrationDocument.expiresAt.
-- Nothing existing is changed or removed. Cases are created from registrations as they are submitted or re-evaluated.

-- AlterTable
ALTER TABLE "RegistrationDocument" ADD COLUMN     "expiresAt" TIMESTAMP(3);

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

