-- Part 2: Institutions & Delegations. ADDITIVE ONLY: nullable link columns on existing tables, new tables,
-- indexes and foreign keys. Nothing is dropped, renamed or rewritten; existing text names are kept.
-- After deploying, open Admin → Institutions → Names in older records and run the scan (it links nothing by itself).

ALTER TABLE "StaffUser" ADD COLUMN "institutionId" TEXT;
ALTER TABLE "Student" ADD COLUMN "institutionId" TEXT;
ALTER TABLE "College" ADD COLUMN "institutionId" TEXT;
ALTER TABLE "Team" ADD COLUMN "institutionId" TEXT;
ALTER TABLE "Tournament" ADD COLUMN "hostInstitutionId" TEXT;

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

-- AddForeignKey
ALTER TABLE "StaffUser" ADD CONSTRAINT "StaffUser_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_hostInstitutionId_fkey" FOREIGN KEY ("hostInstitutionId") REFERENCES "Institution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
