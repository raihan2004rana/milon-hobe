-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('ACTIVE', 'ENDED', 'SAFETY_ENDED');

-- CreateEnum
CREATE TYPE "MessageType" AS ENUM ('TEXT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('NEW_MESSAGE', 'MESSAGE_REACTION', 'CONNECTION_ACTIVE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SafetyEvidenceType" ADD VALUE 'CONVERSATION_REF';
ALTER TYPE "SafetyEvidenceType" ADD VALUE 'MESSAGE_REF';

-- AlterTable
ALTER TABLE "user_profiles" ADD COLUMN     "show_presence_status" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "exclusive_connection_id" UUID NOT NULL,
    "participant_a_id" UUID NOT NULL,
    "participant_b_id" UUID NOT NULL,
    "status" "ConversationStatus" NOT NULL DEFAULT 'ACTIVE',
    "last_message_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_participants" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "last_read_message_id" UUID,
    "last_read_at" TIMESTAMP(3),
    "last_delivered_message_id" UUID,
    "muted_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID,
    "client_message_id" VARCHAR(64),
    "message_type" "MessageType" NOT NULL DEFAULT 'TEXT',
    "content" VARCHAR(2000) NOT NULL,
    "edited_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_reactions" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "reaction" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_reactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "notification_type" "NotificationType" NOT NULL,
    "conversation_id" UUID,
    "message_id" UUID,
    "title" VARCHAR(120) NOT NULL,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "conversations_exclusive_connection_id_key" ON "conversations"("exclusive_connection_id");

-- CreateIndex
CREATE INDEX "conversations_participant_a_id_status_last_message_at_idx" ON "conversations"("participant_a_id", "status", "last_message_at");

-- CreateIndex
CREATE INDEX "conversations_participant_b_id_status_last_message_at_idx" ON "conversations"("participant_b_id", "status", "last_message_at");

-- CreateIndex
CREATE INDEX "conversation_participants_user_id_archived_at_idx" ON "conversation_participants"("user_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_participants_conversation_id_user_id_key" ON "conversation_participants"("conversation_id", "user_id");

-- CreateIndex
CREATE INDEX "messages_conversation_id_created_at_id_idx" ON "messages"("conversation_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "messages_sender_id_idx" ON "messages"("sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_conversation_id_sender_id_client_message_id_key" ON "messages"("conversation_id", "sender_id", "client_message_id");

-- CreateIndex
CREATE INDEX "message_reactions_message_id_idx" ON "message_reactions"("message_id");

-- CreateIndex
CREATE UNIQUE INDEX "message_reactions_message_id_user_id_reaction_key" ON "message_reactions"("message_id", "user_id", "reaction");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_notification_type_message_id_key" ON "notifications"("user_id", "notification_type", "message_id");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_exclusive_connection_id_fkey" FOREIGN KEY ("exclusive_connection_id") REFERENCES "exclusive_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_a_id_fkey" FOREIGN KEY ("participant_a_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_b_id_fkey" FOREIGN KEY ("participant_b_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_last_read_message_id_fkey" FOREIGN KEY ("last_read_message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_last_delivered_message_id_fkey" FOREIGN KEY ("last_delivered_message_id") REFERENCES "messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Custom PostgreSQL Hardening (Phase 09 — Advanced Communication)

-- Canonical participant ordering & terminal timestamp consistency
ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_canonical_pair_check"
  CHECK ("participant_a_id" < "participant_b_id");

ALTER TABLE "conversations"
  ADD CONSTRAINT "conversations_ended_timestamp_check"
  CHECK ("status" = 'ACTIVE' OR "ended_at" IS NOT NULL);

-- Non-empty bounded message text & safe reaction emoji allowlist
ALTER TABLE "messages"
  ADD CONSTRAINT "messages_content_non_empty_check"
  CHECK (length(btrim("content")) > 0 AND char_length("content") <= 2000);

ALTER TABLE "message_reactions"
  ADD CONSTRAINT "message_reactions_allowlist_check"
  CHECK ("reaction" IN ('👍', '❤️', '😂', '😮', '😢', '🙏'));

-- Explicit partial unique index for non-null clientMessageId idempotency
-- (Standard UNIQUE indexes in PostgreSQL treat NULL values as distinct.)
CREATE UNIQUE INDEX "messages_non_null_client_id_idx"
  ON "messages" ("conversation_id", "sender_id", "client_message_id")
  WHERE "client_message_id" IS NOT NULL AND "sender_id" IS NOT NULL;

-- Explicit partial unique index for non-null message-scoped notification deduplication
CREATE UNIQUE INDEX "notifications_non_null_message_dedup_idx"
  ON "notifications" ("user_id", "notification_type", "message_id")
  WHERE "message_id" IS NOT NULL;

-- Prevent silent reactivation of ended or safety-ended conversations
CREATE OR REPLACE FUNCTION "enforce_conversation_lifecycle"()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" IN ('ENDED', 'SAFETY_ENDED')
     AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'Terminal conversation (%) cannot transition to %', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "conversations_lifecycle_trg"
  BEFORE UPDATE ON "conversations"
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_conversation_lifecycle"();
