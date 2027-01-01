-- CreateEnum
CREATE TYPE "VerificationType" AS ENUM ('ADULT_AGE_VERIFICATION', 'IDENTITY_VERIFICATION', 'OPTIONAL_SELFIE_LIVENESS_VERIFICATION');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('NOT_STARTED', 'PENDING', 'IN_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'REQUIRES_RESUBMISSION');

-- CreateEnum
CREATE TYPE "VerificationRejectionReason" AS ENUM ('DOCUMENT_UNREADABLE', 'EXPIRED_DOCUMENT', 'AGE_THRESHOLD_NOT_MET', 'MISMATCHED_INFORMATION', 'PROVIDER_INCONCLUSIVE', 'POLICY_VIOLATION', 'OTHER');

-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'SCHEDULED', 'COMPLETED', 'EXPIRED', 'SAFETY_CANCELLED');

-- CreateEnum
CREATE TYPE "MeetingType" AS ENUM ('COFFEE_OR_TEA', 'WALK_IN_PUBLIC_PARK', 'MEAL_PUBLIC_VENUE', 'MUSEUM_OR_EVENT', 'OTHER_PUBLIC_PLACE');

-- CreateEnum
CREATE TYPE "EmergencyContactMethod" AS ENUM ('EMAIL', 'PHONE');

-- CreateEnum
CREATE TYPE "SafetyCheckInType" AS ENUM ('CHECK_IN', 'SAFE_COMPLETION', 'CONTACT_NOTIFICATION_REQUESTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ConsentType" ADD VALUE 'IDENTITY_VERIFICATION_DATA_PROCESSING';
ALTER TYPE "ConsentType" ADD VALUE 'AGE_VERIFICATION_DATA_PROCESSING';
ALTER TYPE "ConsentType" ADD VALUE 'MEETING_DATA_PROCESSING';
ALTER TYPE "ConsentType" ADD VALUE 'LOCATION_SHARING';
ALTER TYPE "ConsentType" ADD VALUE 'EMERGENCY_CONTACT_DATA_PROCESSING';
ALTER TYPE "ConsentType" ADD VALUE 'SAFETY_NOTIFICATION_AUTHORIZATION';

-- CreateTable
CREATE TABLE "verification_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "verification_type" "VerificationType" NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "provider_id" VARCHAR(32),
    "provider_ref" VARCHAR(128),
    "rejection_reason_category" "VerificationRejectionReason",
    "reviewed_by_user_id" UUID,
    "verified_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_preferences" (
    "user_id" UUID NOT NULL,
    "preferred_meeting_type" "MeetingType",
    "prefer_public_place" BOOLEAN NOT NULL DEFAULT true,
    "preferred_language" VARCHAR(16) NOT NULL DEFAULT 'en',
    "accessibility_notes" VARCHAR(400),
    "general_schedule_note" VARCHAR(400),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meeting_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "meeting_requests" (
    "id" UUID NOT NULL,
    "exclusive_connection_id" UUID NOT NULL,
    "user_a_id" UUID NOT NULL,
    "user_b_id" UUID NOT NULL,
    "initiator_user_id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "status" "MeetingStatus" NOT NULL DEFAULT 'PENDING',
    "meeting_type" "MeetingType" NOT NULL,
    "note" VARCHAR(400),
    "proposed_time" TIMESTAMP(3),
    "proposed_venue_label" VARCHAR(160),
    "user_a_confirmed_at" TIMESTAMP(3),
    "user_b_confirmed_at" TIMESTAMP(3),
    "initiator_checked_in_at" TIMESTAMP(3),
    "recipient_checked_in_at" TIMESTAMP(3),
    "initiator_safe_done_at" TIMESTAMP(3),
    "recipient_safe_done_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meeting_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_location_shares" (
    "id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "approx_label" VARCHAR(120) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meeting_location_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emergency_contacts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" VARCHAR(60) NOT NULL,
    "contact_method" "EmergencyContactMethod" NOT NULL,
    "contact_value" VARCHAR(120) NOT NULL,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emergency_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safety_check_in_events" (
    "id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_type" "SafetyCheckInType" NOT NULL,
    "delivery_status" VARCHAR(40) NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "safety_check_in_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "verification_requests_user_id_verification_type_status_idx" ON "verification_requests"("user_id", "verification_type", "status");

-- CreateIndex
CREATE INDEX "verification_requests_status_created_at_idx" ON "verification_requests"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "verification_requests_provider_id_provider_ref_key" ON "verification_requests"("provider_id", "provider_ref");

-- CreateIndex
CREATE INDEX "meeting_requests_user_a_id_status_updated_at_idx" ON "meeting_requests"("user_a_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "meeting_requests_user_b_id_status_updated_at_idx" ON "meeting_requests"("user_b_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "meeting_requests_exclusive_connection_id_created_at_idx" ON "meeting_requests"("exclusive_connection_id", "created_at");

-- CreateIndex
CREATE INDEX "meeting_requests_status_expires_at_idx" ON "meeting_requests"("status", "expires_at");

-- CreateIndex
CREATE INDEX "meeting_location_shares_meeting_id_owner_user_id_revoked_at_idx" ON "meeting_location_shares"("meeting_id", "owner_user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "meeting_location_shares_expires_at_idx" ON "meeting_location_shares"("expires_at");

-- CreateIndex
CREATE INDEX "emergency_contacts_user_id_created_at_idx" ON "emergency_contacts"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "safety_check_in_events_meeting_id_user_id_recorded_at_idx" ON "safety_check_in_events"("meeting_id", "user_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "verification_requests" ADD CONSTRAINT "verification_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_requests" ADD CONSTRAINT "verification_requests_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_preferences" ADD CONSTRAINT "meeting_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_exclusive_connection_id_fkey" FOREIGN KEY ("exclusive_connection_id") REFERENCES "exclusive_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_user_a_id_fkey" FOREIGN KEY ("user_a_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_user_b_id_fkey" FOREIGN KEY ("user_b_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_initiator_user_id_fkey" FOREIGN KEY ("initiator_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_requests" ADD CONSTRAINT "meeting_requests_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_location_shares" ADD CONSTRAINT "meeting_location_shares_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meeting_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_location_shares" ADD CONSTRAINT "meeting_location_shares_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_location_shares" ADD CONSTRAINT "meeting_location_shares_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_contacts" ADD CONSTRAINT "emergency_contacts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safety_check_in_events" ADD CONSTRAINT "safety_check_in_events_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meeting_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safety_check_in_events" ADD CONSTRAINT "safety_check_in_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Custom PostgreSQL Hardening (Phase 08)

-- At most one active/pending verification request per (user_id, verification_type)
CREATE UNIQUE INDEX "verification_requests_one_live_per_user_type_idx"
  ON "verification_requests" ("user_id", "verification_type")
  WHERE "status" IN ('PENDING', 'IN_REVIEW', 'REQUIRES_RESUBMISSION');

-- Canonical pair ordering & distinct participants on meeting requests
ALTER TABLE "meeting_requests"
  ADD CONSTRAINT "meeting_requests_canonical_pair_check"
  CHECK ("user_a_id" < "user_b_id");

ALTER TABLE "meeting_requests"
  ADD CONSTRAINT "meeting_requests_participants_check"
  CHECK (
    "initiator_user_id" IN ("user_a_id", "user_b_id")
    AND "recipient_user_id" IN ("user_a_id", "user_b_id")
    AND "initiator_user_id" <> "recipient_user_id"
  );

-- At most one live meeting request per canonical pair
CREATE UNIQUE INDEX "meeting_requests_one_live_per_pair_idx"
  ON "meeting_requests" ("user_a_id", "user_b_id")
  WHERE "status" IN ('PENDING', 'ACCEPTED', 'SCHEDULED');

-- Prevent silent reactivation of terminal meetings
CREATE OR REPLACE FUNCTION "enforce_meeting_request_lifecycle"()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" IN ('DECLINED', 'CANCELLED', 'COMPLETED', 'EXPIRED', 'SAFETY_CANCELLED')
     AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'Terminal meeting request (%) cannot transition to %', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "meeting_requests_lifecycle_trg"
  BEFORE UPDATE ON "meeting_requests"
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_meeting_request_lifecycle"();

-- Prevent silent reactivation of rejected/expired/cancelled verifications
CREATE OR REPLACE FUNCTION "enforce_verification_request_lifecycle"()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" IN ('REJECTED', 'EXPIRED', 'CANCELLED')
     AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'Terminal verification request (%) cannot transition to %', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "verification_requests_lifecycle_trg"
  BEFORE UPDATE ON "verification_requests"
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_verification_request_lifecycle"();
