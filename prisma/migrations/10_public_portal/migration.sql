-- Part 10: Public tournament portal.
-- Additive only: 2 new tables (AnnouncementRevision, TournamentSlug) and new columns on Announcement (tournament link,
-- publication status, category, priority, scheduling, attachment, editor) and TournamentSettings (publicPortal JSON).
-- Existing announcements get status PUBLISHED by default (they were sent when created), so nothing disappears.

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
ALTER TABLE "TournamentSettings" ADD COLUMN     "publicPortal" TEXT NOT NULL DEFAULT '{}';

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

-- CreateIndex
CREATE INDEX "AnnouncementRevision_announcementId_createdAt_idx" ON "AnnouncementRevision"("announcementId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TournamentSlug_slug_key" ON "TournamentSlug"("slug");

-- CreateIndex
CREATE INDEX "TournamentSlug_tournamentId_idx" ON "TournamentSlug"("tournamentId");

-- CreateIndex
CREATE INDEX "Announcement_tournamentId_status_idx" ON "Announcement"("tournamentId", "status");

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnnouncementRevision" ADD CONSTRAINT "AnnouncementRevision_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentSlug" ADD CONSTRAINT "TournamentSlug_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

