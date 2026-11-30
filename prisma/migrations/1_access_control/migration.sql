-- Part 1: accounts, roles and permissions. ADDITIVE ONLY: new columns with defaults and new tables.
-- Nothing is dropped, renamed or rewritten; existing rows keep their data. TournamentStaff is kept.
-- Afterwards run the backfill once:  npx tsx scripts/upgrade-tms.ts  (safe to re-run).

ALTER TABLE "StaffUser" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "StaffUser" ADD COLUMN "statusReason" TEXT;
ALTER TABLE "StaffUser" ADD COLUMN "statusChangedAt" TIMESTAMP(3);
ALTER TABLE "StaffUser" ADD COLUMN "statusChangedById" TEXT;
ALTER TABLE "StaffUser" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StaffUser" ADD COLUMN "failedLoginCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StaffUser" ADD COLUMN "lockedUntil" TIMESTAMP(3);
ALTER TABLE "StaffUser" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);
ALTER TABLE "StaffUser" ADD COLUMN "phone" TEXT;
ALTER TABLE "StaffUser" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);

ALTER TABLE "Student" ADD COLUMN "accountStatus" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "Student" ADD COLUMN "accountStatusReason" TEXT;
ALTER TABLE "Student" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "AuditLog" ADD COLUMN "outcome" TEXT NOT NULL DEFAULT 'SUCCESS';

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
