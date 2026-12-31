-- CreateEnum
CREATE TYPE "MatchingSessionStatus" AS ENUM ('WAITING', 'MATCH_FOUND', 'ACCEPTED', 'ACTIVE', 'SKIPPED', 'DISCONNECTED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MatchingEndReason" AS ENUM ('USER_CANCELLED', 'MERGED_INTO_MATCH', 'USER_SKIPPED', 'USER_DISCONNECTED', 'USER_BLOCKED', 'QUEUE_TIMEOUT', 'ACCEPT_TIMEOUT', 'ACCOUNT_UNAVAILABLE');

-- CreateEnum
CREATE TYPE "MatchingEventType" AS ENUM ('ENQUEUED', 'CANCELLED', 'MATCH_CREATED', 'ACCEPTED', 'SKIPPED', 'ACTIVATED', 'DISCONNECTED', 'EXPIRED');

-- AlterTable
ALTER TABLE "user_connection_preferences" ADD COLUMN     "allow_random_matching" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "user_blocks" (
    "id" UUID NOT NULL,
    "blocker_user_id" UUID NOT NULL,
    "blocked_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matching_sessions" (
    "id" UUID NOT NULL,
    "status" "MatchingSessionStatus" NOT NULL,
    "user_a_id" UUID NOT NULL,
    "user_b_id" UUID,
    "user_a_accepted_at" TIMESTAMP(3),
    "user_b_accepted_at" TIMESTAMP(3),
    "ended_by_user_id" UUID,
    "end_reason" "MatchingEndReason",
    "merged_into_session_id" UUID,
    "last_heartbeat_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "matched_at" TIMESTAMP(3),
    "activated_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matching_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_active_matching_slots" (
    "user_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_active_matching_slots_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "matching_history" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "user_a_id" UUID NOT NULL,
    "user_b_id" UUID NOT NULL,
    "outcome" "MatchingSessionStatus" NOT NULL,
    "ended_at" TIMESTAMP(3) NOT NULL,
    "cooldown_until" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matching_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "matching_events" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "event_type" "MatchingEventType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "matching_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_blocks_blocked_user_id_idx" ON "user_blocks"("blocked_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_blocks_blocker_user_id_blocked_user_id_key" ON "user_blocks"("blocker_user_id", "blocked_user_id");

-- CreateIndex
CREATE INDEX "matching_sessions_status_expires_at_idx" ON "matching_sessions"("status", "expires_at");

-- CreateIndex
CREATE INDEX "matching_sessions_status_last_heartbeat_at_idx" ON "matching_sessions"("status", "last_heartbeat_at");

-- CreateIndex
CREATE INDEX "matching_sessions_user_a_id_status_idx" ON "matching_sessions"("user_a_id", "status");

-- CreateIndex
CREATE INDEX "matching_sessions_user_b_id_status_idx" ON "matching_sessions"("user_b_id", "status");

-- CreateIndex
CREATE INDEX "matching_sessions_merged_into_session_id_idx" ON "matching_sessions"("merged_into_session_id");

-- CreateIndex
CREATE INDEX "user_active_matching_slots_session_id_idx" ON "user_active_matching_slots"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "matching_history_session_id_key" ON "matching_history"("session_id");

-- CreateIndex
CREATE INDEX "matching_history_user_a_id_user_b_id_cooldown_until_idx" ON "matching_history"("user_a_id", "user_b_id", "cooldown_until");

-- CreateIndex
CREATE INDEX "matching_history_user_a_id_ended_at_idx" ON "matching_history"("user_a_id", "ended_at");

-- CreateIndex
CREATE INDEX "matching_history_user_b_id_ended_at_idx" ON "matching_history"("user_b_id", "ended_at");

-- CreateIndex
CREATE INDEX "matching_events_session_id_created_at_idx" ON "matching_events"("session_id", "created_at");

-- AddForeignKey
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocker_user_id_fkey" FOREIGN KEY ("blocker_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocked_user_id_fkey" FOREIGN KEY ("blocked_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_sessions" ADD CONSTRAINT "matching_sessions_user_a_id_fkey" FOREIGN KEY ("user_a_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_sessions" ADD CONSTRAINT "matching_sessions_user_b_id_fkey" FOREIGN KEY ("user_b_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_sessions" ADD CONSTRAINT "matching_sessions_ended_by_user_id_fkey" FOREIGN KEY ("ended_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_sessions" ADD CONSTRAINT "matching_sessions_merged_into_session_id_fkey" FOREIGN KEY ("merged_into_session_id") REFERENCES "matching_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_active_matching_slots" ADD CONSTRAINT "user_active_matching_slots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_active_matching_slots" ADD CONSTRAINT "user_active_matching_slots_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "matching_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_history" ADD CONSTRAINT "matching_history_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "matching_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_history" ADD CONSTRAINT "matching_history_user_a_id_fkey" FOREIGN KEY ("user_a_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_history" ADD CONSTRAINT "matching_history_user_b_id_fkey" FOREIGN KEY ("user_b_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_events" ADD CONSTRAINT "matching_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "matching_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matching_events" ADD CONSTRAINT "matching_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Custom PostgreSQL integrity constraints (Phase 04 matching foundation)

-- Prevent self-blocking
ALTER TABLE "user_blocks"
  ADD CONSTRAINT "user_blocks_not_self_check"
  CHECK ("blocker_user_id" <> "blocked_user_id");

-- Canonical participant ordering when paired (also prevents self-matching)
ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_pair_order_check"
  CHECK ("user_b_id" IS NULL OR "user_a_id" < "user_b_id");

-- Prevent a session from merging into itself
ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_not_self_merge_check"
  CHECK ("merged_into_session_id" IS NULL OR "merged_into_session_id" <> "id");

-- Ensure MERGED_INTO_MATCH always records CANCELLED status and survivor session reference
ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_merged_consistency_check"
  CHECK (
    "end_reason" IS DISTINCT FROM 'MERGED_INTO_MATCH'
    OR ("status" = 'CANCELLED' AND "merged_into_session_id" IS NOT NULL)
  );

-- WAITING queue rows must be unpaired
ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_waiting_unpaired_check"
  CHECK ("status" <> 'WAITING' OR "user_b_id" IS NULL);

-- Paired lifecycle states require user_b_id
ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_paired_requires_user_b_check"
  CHECK (
    "status" NOT IN ('MATCH_FOUND', 'ACCEPTED', 'ACTIVE', 'SKIPPED', 'DISCONNECTED')
    OR "user_b_id" IS NOT NULL
  );

-- State-required timestamps
ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_matched_timestamp_check"
  CHECK (
    "status" NOT IN ('MATCH_FOUND', 'ACCEPTED', 'ACTIVE')
    OR "matched_at" IS NOT NULL
  );

ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_active_timestamp_check"
  CHECK (
    "status" <> 'ACTIVE'
    OR (
      "activated_at" IS NOT NULL
      AND "user_a_accepted_at" IS NOT NULL
      AND "user_b_accepted_at" IS NOT NULL
    )
  );

ALTER TABLE "matching_sessions"
  ADD CONSTRAINT "matching_sessions_terminal_timestamp_check"
  CHECK (
    "status" NOT IN ('SKIPPED', 'DISCONNECTED', 'EXPIRED', 'CANCELLED')
    OR "ended_at" IS NOT NULL
  );

-- Matching history canonical pair ordering & terminal paired outcomes
ALTER TABLE "matching_history"
  ADD CONSTRAINT "matching_history_pair_order_check"
  CHECK ("user_a_id" < "user_b_id");

ALTER TABLE "matching_history"
  ADD CONSTRAINT "matching_history_outcome_check"
  CHECK ("outcome" IN ('SKIPPED', 'DISCONNECTED', 'EXPIRED'));

-- Defense-in-depth partial unique indexes (primary cross-column guarantee is user_active_matching_slots PK)
CREATE UNIQUE INDEX "matching_sessions_user_a_active_idx"
  ON "matching_sessions" ("user_a_id")
  WHERE "status" IN ('WAITING', 'MATCH_FOUND', 'ACCEPTED', 'ACTIVE');

CREATE UNIQUE INDEX "matching_sessions_user_b_active_idx"
  ON "matching_sessions" ("user_b_id")
  WHERE "user_b_id" IS NOT NULL AND "status" IN ('WAITING', 'MATCH_FOUND', 'ACCEPTED', 'ACTIVE');

-- Prevent duplicate singleton lifecycle events (MATCH_CREATED, ACTIVATED) per session
CREATE UNIQUE INDEX "matching_events_singleton_idx"
  ON "matching_events" ("session_id", "event_type")
  WHERE "event_type" IN ('MATCH_CREATED', 'ACTIVATED');
