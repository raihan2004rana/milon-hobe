-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "outcome" VARCHAR(32),
ADD COLUMN     "reason" VARCHAR(120),
ADD COLUMN     "request_id" VARCHAR(64);

-- CreateIndex
CREATE INDEX "audit_logs_target_type_target_id_created_at_idx" ON "audit_logs"("target_type", "target_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");


-- Custom PostgreSQL Hardening (Phase 10 — Append-Only Audit Log Protection)
-- Blocks all DELETE operations on audit_logs and blocks all UPDATE operations EXCEPT
-- FK anonymization (actor_user_id -> NULL) triggered when a User record is deleted.
-- Note: Database superusers can disable triggers; production deployments MUST run
-- the API with a non-owner, least-privilege role without UPDATE/DELETE/TRUNCATE on audit_logs.
CREATE OR REPLACE FUNCTION "prevent_audit_log_mutation"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit_logs is append-only; DELETE operations are prohibited';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."actor_user_id" IS NOT NULL
       AND NEW."actor_user_id" IS NULL
       AND NEW."id" = OLD."id"
       AND NEW."action" = OLD."action"
       AND NEW."target_type" = OLD."target_type"
       AND NEW."target_id" IS NOT DISTINCT FROM OLD."target_id"
       AND NEW."outcome" IS NOT DISTINCT FROM OLD."outcome"
       AND NEW."reason" IS NOT DISTINCT FROM OLD."reason"
       AND NEW."request_id" IS NOT DISTINCT FROM OLD."request_id"
       AND NEW."metadata" IS NOT DISTINCT FROM OLD."metadata"
       AND NEW."ip_hash" IS NOT DISTINCT FROM OLD."ip_hash"
       AND NEW."created_at" = OLD."created_at" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'audit_logs is append-only; UPDATE operations are prohibited';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_logs_immutable_trg"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_audit_log_mutation"();
