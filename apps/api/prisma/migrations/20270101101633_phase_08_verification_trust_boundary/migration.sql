-- AlterTable
ALTER TABLE "verification_requests" ADD COLUMN     "provider_attestation_hash" VARCHAR(64),
ADD COLUMN     "provider_verified_at" TIMESTAMP(3),
ADD COLUMN     "revoked_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "verification_requests_user_id_verification_type_created_at_idx" ON "verification_requests"("user_id", "verification_type", "created_at");

-- Custom PostgreSQL Trust-Boundary Hardening (Phase 08 Security Correction)

-- A VERIFIED verification_requests row MUST carry authenticated provider evidence
-- (non-empty provider_id != 'none', provider_ref, provider_verified_at,
-- 64-char SHA-256 provider_attestation_hash, verified_at) and MUST NOT be revoked.
ALTER TABLE "verification_requests"
  ADD CONSTRAINT "verification_requests_verified_evidence_check"
  CHECK (
    "status" <> 'VERIFIED'
    OR (
      "provider_id" IS NOT NULL
      AND length(trim("provider_id")) > 0
      AND lower(trim("provider_id")) <> 'none'
      AND "provider_ref" IS NOT NULL
      AND length(trim("provider_ref")) > 0
      AND "provider_verified_at" IS NOT NULL
      AND "provider_attestation_hash" IS NOT NULL
      AND "provider_attestation_hash" ~ '^[a-f0-9]{64}$'
      AND "verified_at" IS NOT NULL
      AND "revoked_at" IS NULL
    )
  );

-- Strengthen lifecycle trigger to protect terminal states, require provider evidence
-- on transition into VERIFIED, and prevent mutation of recorded provider attestation.
CREATE OR REPLACE FUNCTION "enforce_verification_request_lifecycle"()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" IN ('REJECTED', 'EXPIRED', 'CANCELLED')
     AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'Terminal verification request (%) cannot transition to %', OLD."status", NEW."status";
  END IF;

  IF OLD."provider_verified_at" IS NOT NULL THEN
    IF NEW."user_id" <> OLD."user_id"
       OR NEW."verification_type" <> OLD."verification_type"
       OR NEW."provider_id" IS DISTINCT FROM OLD."provider_id"
       OR NEW."provider_ref" IS DISTINCT FROM OLD."provider_ref"
       OR NEW."provider_verified_at" IS DISTINCT FROM OLD."provider_verified_at"
       OR NEW."provider_attestation_hash" IS DISTINCT FROM OLD."provider_attestation_hash" THEN
      RAISE EXCEPTION 'Authenticated provider attestation fields are immutable once recorded';
    END IF;
  END IF;

  IF NEW."status" = 'VERIFIED' AND OLD."status" <> 'VERIFIED' THEN
    IF NEW."provider_id" IS NULL
       OR lower(trim(NEW."provider_id")) = 'none'
       OR NEW."provider_ref" IS NULL
       OR NEW."provider_verified_at" IS NULL
       OR NEW."provider_attestation_hash" IS NULL
       OR NEW."provider_attestation_hash" !~ '^[a-f0-9]{64}$'
       OR NEW."revoked_at" IS NOT NULL THEN
      RAISE EXCEPTION 'Transition to VERIFIED requires unrevoked authenticated provider attestation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
