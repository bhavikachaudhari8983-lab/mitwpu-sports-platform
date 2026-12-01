-- Part 5: registration management. Additive: 8 new tables; new nullable / defaulted columns on Registration, Team,
-- RegistrationHistory and Tournament; indexes and foreign keys. The only change to an existing column is the DEFAULT of
-- Registration.status for NEW rows (SUBMITTED -> DRAFT). Nothing is removed. Run npm run tms:upgrade afterwards to
-- link existing entries to their tournament and rename older status values (with history).

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "configVersion" INTEGER,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "delegationId" TEXT,
ADD COLUMN     "institutionId" TEXT,
ADD COLUMN     "late" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "tournamentId" TEXT,
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "waitlistExpiresAt" TIMESTAMP(3),
ADD COLUMN     "waitlistPriority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "waitlistedAt" TIMESTAMP(3),
ADD COLUMN     "withdrawalReason" TEXT,
ADD COLUMN     "withdrawalRequestedAt" TIMESTAMP(3),
ALTER COLUMN "status" SET DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "configVersion" INTEGER,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "delegationId" TEXT,
ADD COLUMN     "late" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "tournamentId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "waitlistExpiresAt" TIMESTAMP(3),
ADD COLUMN     "waitlistPriority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "waitlistedAt" TIMESTAMP(3),
ADD COLUMN     "withdrawalReason" TEXT,
ADD COLUMN     "withdrawalRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "registrationSeq" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "RegistrationHistory" ADD COLUMN     "actorType" TEXT NOT NULL DEFAULT 'STAFF',
ADD COLUMN     "notes" TEXT;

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

    CONSTRAINT "StaffNotification_pkey" PRIMARY KEY ("id")
);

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
CREATE INDEX "Registration_tournamentId_status_idx" ON "Registration"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "Registration_institutionId_idx" ON "Registration"("institutionId");

-- CreateIndex
CREATE INDEX "Registration_delegationId_idx" ON "Registration"("delegationId");

-- CreateIndex
CREATE INDEX "Team_tournamentId_status_idx" ON "Team"("tournamentId", "status");

-- CreateIndex
CREATE INDEX "Team_institutionId_idx" ON "Team"("institutionId");

-- CreateIndex
CREATE INDEX "Team_delegationId_idx" ON "Team"("delegationId");

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_delegationId_fkey" FOREIGN KEY ("delegationId") REFERENCES "Delegation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationFormField" ADD CONSTRAINT "RegistrationFormField_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

