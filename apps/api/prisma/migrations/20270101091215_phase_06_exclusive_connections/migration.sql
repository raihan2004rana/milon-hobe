-- CreateEnum
CREATE TYPE "ExclusiveConnectionStatus" AS ENUM ('PENDING', 'ACTIVE', 'DECLINED', 'CANCELLED', 'ENDED', 'EXPIRED', 'SAFETY_ENDED');

-- CreateTable
CREATE TABLE "exclusive_connections" (
    "id" UUID NOT NULL,
    "matching_session_id" UUID NOT NULL,
    "user_a_id" UUID NOT NULL,
    "user_b_id" UUID NOT NULL,
    "initiator_user_id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "status" "ExclusiveConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "initiator_accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recipient_accepted_at" TIMESTAMP(3),
    "activated_at" TIMESTAMP(3),
    "declined_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "ended_by_user_id" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exclusive_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exclusive_connections_user_a_id_status_updated_at_idx" ON "exclusive_connections"("user_a_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "exclusive_connections_user_b_id_status_updated_at_idx" ON "exclusive_connections"("user_b_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "exclusive_connections_matching_session_id_created_at_idx" ON "exclusive_connections"("matching_session_id", "created_at");

-- CreateIndex
CREATE INDEX "exclusive_connections_status_expires_at_idx" ON "exclusive_connections"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "exclusive_connections" ADD CONSTRAINT "exclusive_connections_matching_session_id_fkey" FOREIGN KEY ("matching_session_id") REFERENCES "matching_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exclusive_connections" ADD CONSTRAINT "exclusive_connections_user_a_id_fkey" FOREIGN KEY ("user_a_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exclusive_connections" ADD CONSTRAINT "exclusive_connections_user_b_id_fkey" FOREIGN KEY ("user_b_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exclusive_connections" ADD CONSTRAINT "exclusive_connections_initiator_user_id_fkey" FOREIGN KEY ("initiator_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exclusive_connections" ADD CONSTRAINT "exclusive_connections_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exclusive_connections" ADD CONSTRAINT "exclusive_connections_ended_by_user_id_fkey" FOREIGN KEY ("ended_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Custom PostgreSQL Hardening (Phase 06)
ALTER TABLE "exclusive_connections"
  ADD CONSTRAINT "exclusive_connections_canonical_pair_check"
  CHECK ("user_a_id" < "user_b_id");

ALTER TABLE "exclusive_connections"
  ADD CONSTRAINT "exclusive_connections_participants_check"
  CHECK (
    "initiator_user_id" IN ("user_a_id", "user_b_id")
    AND "recipient_user_id" IN ("user_a_id", "user_b_id")
    AND "initiator_user_id" <> "recipient_user_id"
  );

ALTER TABLE "exclusive_connections"
  ADD CONSTRAINT "exclusive_connections_active_requires_mutual_accept_check"
  CHECK (
    "status" <> 'ACTIVE'
    OR ("recipient_accepted_at" IS NOT NULL AND "activated_at" IS NOT NULL)
  );

-- Guarantees at most ONE live invitation or active connection per canonical pair.
CREATE UNIQUE INDEX "exclusive_connections_one_live_per_pair_idx"
  ON "exclusive_connections" ("user_a_id", "user_b_id")
  WHERE "status" IN ('PENDING', 'ACTIVE');

-- Prevents terminal connections from reactivating or rewriting participant identity.
CREATE OR REPLACE FUNCTION "enforce_exclusive_connection_lifecycle"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."id" <> OLD."id"
     OR NEW."matching_session_id" <> OLD."matching_session_id"
     OR NEW."user_a_id" <> OLD."user_a_id"
     OR NEW."user_b_id" <> OLD."user_b_id"
     OR NEW."initiator_user_id" <> OLD."initiator_user_id"
     OR NEW."recipient_user_id" <> OLD."recipient_user_id" THEN
    RAISE EXCEPTION 'Exclusive connection identity columns are immutable';
  END IF;

  IF OLD."status" IN ('DECLINED', 'CANCELLED', 'ENDED', 'EXPIRED', 'SAFETY_ENDED')
     AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'Terminal exclusive connection (%) cannot transition to %', OLD."status", NEW."status";
  END IF;

  IF OLD."status" = 'ACTIVE' AND NEW."status" = 'PENDING' THEN
    RAISE EXCEPTION 'Active exclusive connection cannot revert to PENDING';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "exclusive_connections_lifecycle_trg"
  BEFORE UPDATE ON "exclusive_connections"
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_exclusive_connection_lifecycle"();
