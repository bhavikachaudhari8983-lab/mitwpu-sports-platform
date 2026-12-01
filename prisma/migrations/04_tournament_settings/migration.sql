-- Part 4: tournament settings & rules. Additive only: 11 new tables, their indexes and foreign keys.
-- No existing table or column is changed or dropped.

-- CreateTable
CREATE TABLE "TournamentSettings" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "participation" TEXT NOT NULL DEFAULT '{}',
    "host" TEXT NOT NULL DEFAULT '{}',
    "registration" TEXT NOT NULL DEFAULT '{}',
    "teams" TEXT NOT NULL DEFAULT '{}',
    "competition" TEXT NOT NULL DEFAULT '{}',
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

