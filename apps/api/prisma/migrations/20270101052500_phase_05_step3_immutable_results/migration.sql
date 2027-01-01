-- Phase 05 Step 3: Database-level immutability trigger on assessment_results.
-- Prevents silent modification of historical dimension scores, questionnaire version,
-- algorithm version, ownership, or timestamps. Allows updating ONLY is_latest_for_algorithm
-- when a future algorithm version supersedes an earlier row, and allows ON DELETE CASCADE
-- when a user deletes their account.

CREATE OR REPLACE FUNCTION enforce_assessment_result_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."attempt_id" IS DISTINCT FROM OLD."attempt_id"
    OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
    OR NEW."questionnaire_id" IS DISTINCT FROM OLD."questionnaire_id"
    OR NEW."questionnaire_version" IS DISTINCT FROM OLD."questionnaire_version"
    OR NEW."algorithm_version" IS DISTINCT FROM OLD."algorithm_version"
    OR NEW."dimension_scores" IS DISTINCT FROM OLD."dimension_scores"
    OR NEW."calculated_at" IS DISTINCT FROM OLD."calculated_at"
  THEN
    RAISE EXCEPTION 'Historical assessment result % is immutable', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "assessment_results_immutability_trg"
  BEFORE UPDATE ON "assessment_results"
  FOR EACH ROW EXECUTE FUNCTION enforce_assessment_result_immutability();
