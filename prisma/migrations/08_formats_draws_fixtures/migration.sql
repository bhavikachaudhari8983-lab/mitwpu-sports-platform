-- Part 8: Tournament formats, draws & fixtures.
-- Additive only: new tables (Draw, ReadinessOverride, Heat, HeatLane, VenueUnavailability) and new nullable columns on
-- Event, Match and Venue. Nothing is dropped, renamed or retyped.
--
-- Data step at the end: fixtures created before this migration were already public, so they are marked published
-- (publishedAt = createdAt). Without it they would disappear from public pages. Run `npm run tms:upgrade` afterwards
-- to record a LEGACY draw for each event that already has fixtures.


-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "formatOptions" TEXT;

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "drawId" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "publishedById" TEXT,
ADD COLUMN     "stage" TEXT;

-- AlterTable
ALTER TABLE "Venue" ADD COLUMN     "capacity" INTEGER,
ADD COLUMN     "closesAt" TEXT,
ADD COLUMN     "opensAt" TEXT,
ADD COLUMN     "sports" TEXT,
ADD COLUMN     "type" TEXT;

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

-- CreateIndex
CREATE INDEX "VenueUnavailability_venueId_startsAt_idx" ON "VenueUnavailability"("venueId", "startsAt");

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
CREATE INDEX "Match_drawId_idx" ON "Match"("drawId");

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_drawId_fkey" FOREIGN KEY ("drawId") REFERENCES "Draw"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VenueUnavailability" ADD CONSTRAINT "VenueUnavailability_venueId_fkey" FOREIGN KEY ("venueId") REFERENCES "Venue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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


-- Existing fixtures stay public (they were visible before publication existed).
UPDATE "Match" SET "publishedAt" = "createdAt" WHERE "publishedAt" IS NULL;
