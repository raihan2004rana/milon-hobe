-- CreateEnum
CREATE TYPE "SafetyReportCategory" AS ENUM ('HARASSMENT', 'ABUSIVE_BEHAVIOR', 'THREATS_OR_INTIMIDATION', 'SPAM', 'FAKE_OR_IMPERSONATION_PROFILE', 'INAPPROPRIATE_PROFILE_CONTENT', 'UNWANTED_CONTACT', 'SEXUAL_HARASSMENT', 'SCAM_OR_FRAUD', 'PRIVACY_VIOLATION', 'OTHER');

-- CreateEnum
CREATE TYPE "SafetyReportStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_MORE_INFORMATION', 'ACTION_TAKEN', 'NO_ACTION', 'DISMISSED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SafetyReportPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "SafetyEvidenceType" AS ENUM ('PROFILE_REF', 'MATCHING_SESSION_REF', 'EXCLUSIVE_CONNECTION_REF');

-- CreateEnum
CREATE TYPE "ModerationActionType" AS ENUM ('WARNING', 'ACCOUNT_RESTRICTION', 'TEMPORARY_SUSPENSION', 'PERMANENT_SUSPENSION', 'REPORT_DISMISSED', 'NO_ACTION');

-- CreateEnum
CREATE TYPE "ModerationActionStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'OVERTURNED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ModerationAppealStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'UPHELD', 'OVERTURNED', 'CLOSED');

-- CreateTable
CREATE TABLE "safety_reports" (
    "id" UUID NOT NULL,
    "reporter_user_id" UUID,
    "target_user_id" UUID NOT NULL,
    "category" "SafetyReportCategory" NOT NULL,
    "priority" "SafetyReportPriority" NOT NULL DEFAULT 'LOW',
    "status" "SafetyReportStatus" NOT NULL DEFAULT 'SUBMITTED',
    "description" VARCHAR(1000),
    "assigned_to_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "safety_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_evidence_refs" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "evidence_type" "SafetyEvidenceType" NOT NULL,
    "reference_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_evidence_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_notes" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "author_user_id" UUID,
    "content" VARCHAR(1000) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "moderation_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_actions" (
    "id" UUID NOT NULL,
    "report_id" UUID,
    "target_user_id" UUID NOT NULL,
    "moderator_user_id" UUID,
    "action_type" "ModerationActionType" NOT NULL,
    "status" "ModerationActionStatus" NOT NULL DEFAULT 'ACTIVE',
    "reason_category" VARCHAR(60) NOT NULL,
    "user_explanation" VARCHAR(500) NOT NULL,
    "effective_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_appeals" (
    "id" UUID NOT NULL,
    "moderation_action_id" UUID NOT NULL,
    "appellant_user_id" UUID NOT NULL,
    "reviewer_user_id" UUID,
    "status" "ModerationAppealStatus" NOT NULL DEFAULT 'SUBMITTED',
    "explanation" VARCHAR(1000),
    "decision_explanation" VARCHAR(500),
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "moderation_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "safety_reports_status_priority_created_at_idx" ON "safety_reports"("status", "priority", "created_at");

-- CreateIndex
CREATE INDEX "safety_reports_reporter_user_id_created_at_idx" ON "safety_reports"("reporter_user_id", "created_at");

-- CreateIndex
CREATE INDEX "safety_reports_target_user_id_status_idx" ON "safety_reports"("target_user_id", "status");

-- CreateIndex
CREATE INDEX "safety_reports_assigned_to_id_status_idx" ON "safety_reports"("assigned_to_id", "status");

-- CreateIndex
CREATE INDEX "report_evidence_refs_report_id_idx" ON "report_evidence_refs"("report_id");

-- CreateIndex
CREATE INDEX "moderation_notes_report_id_created_at_idx" ON "moderation_notes"("report_id", "created_at");

-- CreateIndex
CREATE INDEX "moderation_actions_target_user_id_status_expires_at_idx" ON "moderation_actions"("target_user_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "moderation_actions_report_id_idx" ON "moderation_actions"("report_id");

-- CreateIndex
CREATE INDEX "moderation_actions_status_expires_at_idx" ON "moderation_actions"("status", "expires_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_appellant_user_id_created_at_idx" ON "moderation_appeals"("appellant_user_id", "created_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_status_created_at_idx" ON "moderation_appeals"("status", "created_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_moderation_action_id_idx" ON "moderation_appeals"("moderation_action_id");

-- AddForeignKey
ALTER TABLE "safety_reports" ADD CONSTRAINT "safety_reports_reporter_user_id_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safety_reports" ADD CONSTRAINT "safety_reports_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safety_reports" ADD CONSTRAINT "safety_reports_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_evidence_refs" ADD CONSTRAINT "report_evidence_refs_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "safety_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_notes" ADD CONSTRAINT "moderation_notes_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "safety_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_notes" ADD CONSTRAINT "moderation_notes_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "safety_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_moderator_user_id_fkey" FOREIGN KEY ("moderator_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_moderation_action_id_fkey" FOREIGN KEY ("moderation_action_id") REFERENCES "moderation_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_appellant_user_id_fkey" FOREIGN KEY ("appellant_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Custom PostgreSQL Hardening (Phase 07)
ALTER TABLE "safety_reports"
  ADD CONSTRAINT "safety_reports_no_self_report_check"
  CHECK ("reporter_user_id" IS NULL OR "reporter_user_id" <> "target_user_id");

ALTER TABLE "moderation_actions"
  ADD CONSTRAINT "moderation_actions_temp_suspension_requires_expiry_check"
  CHECK ("action_type" <> 'TEMPORARY_SUSPENSION' OR "expires_at" IS NOT NULL);

-- Prevent duplicate-flooding identical open reports from the same reporter against the same target.
CREATE UNIQUE INDEX "safety_reports_no_duplicate_open_idx"
  ON "safety_reports" ("reporter_user_id", "target_user_id", "category")
  WHERE "reporter_user_id" IS NOT NULL
    AND "status" IN ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_MORE_INFORMATION');

-- Guarantee at most ONE active appeal per enforcement action.
CREATE UNIQUE INDEX "moderation_appeals_one_live_per_action_idx"
  ON "moderation_appeals" ("moderation_action_id")
  WHERE "status" IN ('SUBMITTED', 'UNDER_REVIEW');

-- Submitted evidence references are immutable (prevents silent post-submission tampering).
CREATE OR REPLACE FUNCTION "prevent_evidence_ref_update"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Report evidence references are immutable after submission';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "report_evidence_refs_immutable_trg"
  BEFORE UPDATE ON "report_evidence_refs"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_evidence_ref_update"();
