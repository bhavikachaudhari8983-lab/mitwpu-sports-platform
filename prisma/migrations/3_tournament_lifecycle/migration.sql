-- Part 3: Tournament lifecycle. ADDITIVE ONLY: new nullable / defaulted columns on Tournament, new history tables,
-- indexes and foreign keys. Existing statuses, dates and history rows are not rewritten (visibility defaults to PUBLIC, as before).
-- After deploying run: npx tsx scripts/upgrade-tms.ts  (assigns tournament codes, records sports and venues already used).

ALTER TABLE "Tournament" ADD COLUMN "shortName" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "code" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "category" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "competitionType" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "governingBody" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "formatSummary" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "edition" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "Tournament" ADD COLUMN "requiresApproval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Tournament" ADD COLUMN "hasRegistration" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Tournament" ADD COLUMN "participantLimit" INTEGER;
ALTER TABLE "Tournament" ADD COLUMN "teamLimit" INTEGER;
ALTER TABLE "Tournament" ADD COLUMN "wizardStep" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Tournament" ADD COLUMN "createdById" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "reviewerId" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "postponementState" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "completedAt" TIMESTAMP(3);
ALTER TABLE "Tournament" ADD COLUMN "completedById" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "Tournament" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Tournament" ADD COLUMN "logoKey" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "logoMime" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "bannerKey" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "bannerMime" TEXT;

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
CREATE UNIQUE INDEX "Tournament_code_key" ON "Tournament"("code");

-- CreateIndex
CREATE INDEX "Tournament_season_idx" ON "Tournament"("season");

-- CreateIndex
CREATE INDEX "Tournament_scope_idx" ON "Tournament"("scope");

-- CreateIndex
CREATE INDEX "Tournament_hostInstitutionId_idx" ON "Tournament"("hostInstitutionId");

-- CreateIndex
CREATE INDEX "Tournament_startDate_idx" ON "Tournament"("startDate");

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
