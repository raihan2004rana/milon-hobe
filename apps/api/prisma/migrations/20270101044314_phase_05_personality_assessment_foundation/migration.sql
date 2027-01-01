-- CreateEnum
CREATE TYPE "AssessmentQuestionnaireStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "AssessmentQuestionType" AS ENUM ('LIKERT_5', 'SINGLE_CHOICE', 'MULTI_CHOICE');

-- CreateEnum
CREATE TYPE "AssessmentAttemptStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ABANDONED');

-- AlterEnum
ALTER TYPE "ConsentType" ADD VALUE 'PERSONALITY_ASSESSMENT_DATA_USE';

-- CreateTable
CREATE TABLE "personality_dimensions" (
    "id" UUID NOT NULL,
    "key" VARCHAR(50) NOT NULL,
    "display_name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(400) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "personality_dimensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_questionnaires" (
    "id" UUID NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "version" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(600) NOT NULL,
    "disclaimer" VARCHAR(500) NOT NULL,
    "status" "AssessmentQuestionnaireStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assessment_questionnaires_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_questions" (
    "id" UUID NOT NULL,
    "questionnaire_id" UUID NOT NULL,
    "dimension_id" UUID NOT NULL,
    "question_key" VARCHAR(60) NOT NULL,
    "prompt" VARCHAR(500) NOT NULL,
    "question_type" "AssessmentQuestionType" NOT NULL,
    "display_order" INTEGER NOT NULL,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "scoring_weight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "reverse_scored" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assessment_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_options" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "option_key" VARCHAR(60) NOT NULL,
    "label" VARCHAR(160) NOT NULL,
    "display_order" INTEGER NOT NULL,
    "score_value" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_attempts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "questionnaire_id" UUID NOT NULL,
    "questionnaire_version" INTEGER NOT NULL,
    "status" "AssessmentAttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "abandoned_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assessment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_answers" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "selected_option_id" UUID,
    "selected_option_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "likert_value" INTEGER,
    "answered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assessment_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_results" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "questionnaire_id" UUID NOT NULL,
    "questionnaire_version" INTEGER NOT NULL,
    "algorithm_version" VARCHAR(32) NOT NULL,
    "dimension_scores" JSONB NOT NULL,
    "is_latest_for_algorithm" BOOLEAN NOT NULL DEFAULT true,
    "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "personality_dimensions_key_key" ON "personality_dimensions"("key");

-- CreateIndex
CREATE INDEX "personality_dimensions_is_active_sort_order_idx" ON "personality_dimensions"("is_active", "sort_order");

-- CreateIndex
CREATE INDEX "assessment_questionnaires_key_status_version_idx" ON "assessment_questionnaires"("key", "status", "version");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_questionnaires_key_version_key" ON "assessment_questionnaires"("key", "version");

-- CreateIndex
CREATE INDEX "assessment_questions_questionnaire_id_is_active_display_ord_idx" ON "assessment_questions"("questionnaire_id", "is_active", "display_order");

-- CreateIndex
CREATE INDEX "assessment_questions_dimension_id_idx" ON "assessment_questions"("dimension_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_questions_questionnaire_id_question_key_key" ON "assessment_questions"("questionnaire_id", "question_key");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_questions_questionnaire_id_display_order_key" ON "assessment_questions"("questionnaire_id", "display_order");

-- CreateIndex
CREATE INDEX "assessment_options_question_id_display_order_idx" ON "assessment_options"("question_id", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_options_question_id_option_key_key" ON "assessment_options"("question_id", "option_key");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_options_question_id_display_order_key" ON "assessment_options"("question_id", "display_order");

-- CreateIndex
CREATE INDEX "assessment_attempts_user_id_status_started_at_idx" ON "assessment_attempts"("user_id", "status", "started_at");

-- CreateIndex
CREATE INDEX "assessment_attempts_user_id_questionnaire_id_idx" ON "assessment_attempts"("user_id", "questionnaire_id");

-- CreateIndex
CREATE INDEX "assessment_attempts_questionnaire_id_idx" ON "assessment_attempts"("questionnaire_id");

-- CreateIndex
CREATE INDEX "assessment_answers_attempt_id_idx" ON "assessment_answers"("attempt_id");

-- CreateIndex
CREATE INDEX "assessment_answers_question_id_idx" ON "assessment_answers"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_answers_attempt_id_question_id_key" ON "assessment_answers"("attempt_id", "question_id");

-- CreateIndex
CREATE INDEX "assessment_results_user_id_questionnaire_version_calculated_idx" ON "assessment_results"("user_id", "questionnaire_version", "calculated_at");

-- CreateIndex
CREATE INDEX "assessment_results_questionnaire_id_idx" ON "assessment_results"("questionnaire_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_results_attempt_id_algorithm_version_key" ON "assessment_results"("attempt_id", "algorithm_version");

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_questionnaire_id_fkey" FOREIGN KEY ("questionnaire_id") REFERENCES "assessment_questionnaires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_dimension_id_fkey" FOREIGN KEY ("dimension_id") REFERENCES "personality_dimensions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_options" ADD CONSTRAINT "assessment_options_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "assessment_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_questionnaire_id_fkey" FOREIGN KEY ("questionnaire_id") REFERENCES "assessment_questionnaires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "assessment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "assessment_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_selected_option_id_fkey" FOREIGN KEY ("selected_option_id") REFERENCES "assessment_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_results" ADD CONSTRAINT "assessment_results_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "assessment_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_results" ADD CONSTRAINT "assessment_results_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_results" ADD CONSTRAINT "assessment_results_questionnaire_id_fkey" FOREIGN KEY ("questionnaire_id") REFERENCES "assessment_questionnaires"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Custom PostgreSQL Integrity Constraints, Partial Indexes & Immutability Triggers
-- ============================================================================

-- Key & value checks
ALTER TABLE "personality_dimensions"
  ADD CONSTRAINT "personality_dimensions_key_format_check"
  CHECK ("key" ~ '^[a-z][a-z0-9_]{1,49}$');

ALTER TABLE "assessment_questionnaires"
  ADD CONSTRAINT "assessment_questionnaires_key_format_check"
  CHECK ("key" ~ '^[a-z][a-z0-9_]{1,59}$'),
  ADD CONSTRAINT "assessment_questionnaires_version_positive_check"
  CHECK ("version" >= 1),
  ADD CONSTRAINT "assessment_questionnaires_published_at_check"
  CHECK (
    ("status" = 'DRAFT' AND "published_at" IS NULL)
    OR ("status" IN ('PUBLISHED', 'RETIRED') AND "published_at" IS NOT NULL)
  );

ALTER TABLE "assessment_questions"
  ADD CONSTRAINT "assessment_questions_key_format_check"
  CHECK ("question_key" ~ '^[a-z][a-z0-9_]{1,59}$'),
  ADD CONSTRAINT "assessment_questions_display_order_non_neg_check"
  CHECK ("display_order" >= 0),
  ADD CONSTRAINT "assessment_questions_weight_positive_check"
  CHECK ("scoring_weight" > 0);

ALTER TABLE "assessment_options"
  ADD CONSTRAINT "assessment_options_key_format_check"
  CHECK ("option_key" ~ '^[a-z][a-z0-9_]{1,59}$'),
  ADD CONSTRAINT "assessment_options_display_order_non_neg_check"
  CHECK ("display_order" >= 0);

ALTER TABLE "assessment_attempts"
  ADD CONSTRAINT "assessment_attempts_version_positive_check"
  CHECK ("questionnaire_version" >= 1),
  ADD CONSTRAINT "assessment_attempts_status_timestamps_check"
  CHECK (
    ("status" = 'IN_PROGRESS' AND "completed_at" IS NULL AND "abandoned_at" IS NULL)
    OR ("status" = 'COMPLETED' AND "completed_at" IS NOT NULL AND "abandoned_at" IS NULL)
    OR ("status" = 'ABANDONED' AND "abandoned_at" IS NOT NULL AND "completed_at" IS NULL)
  );

ALTER TABLE "assessment_answers"
  ADD CONSTRAINT "assessment_answers_likert_range_check"
  CHECK ("likert_value" IS NULL OR ("likert_value" >= 1 AND "likert_value" <= 5));

ALTER TABLE "assessment_results"
  ADD CONSTRAINT "assessment_results_version_positive_check"
  CHECK ("questionnaire_version" >= 1);

-- Prevent duplicate concurrent IN_PROGRESS attempts for the same user & questionnaire version
CREATE UNIQUE INDEX "assessment_attempts_single_in_progress_idx"
  ON "assessment_attempts"("user_id", "questionnaire_id")
  WHERE "status" = 'IN_PROGRESS';

-- Trigger: Published / Retired questionnaires are immutable (only PUBLISHED -> RETIRED allowed)
CREATE OR REPLACE FUNCTION enforce_questionnaire_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('PUBLISHED', 'RETIRED') THEN
      RAISE EXCEPTION 'Cannot delete published or retired questionnaire version %', OLD."id";
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."status" IN ('PUBLISHED', 'RETIRED') THEN
    IF NEW."id" IS DISTINCT FROM OLD."id"
      OR NEW."key" IS DISTINCT FROM OLD."key"
      OR NEW."version" IS DISTINCT FROM OLD."version"
      OR NEW."title" IS DISTINCT FROM OLD."title"
      OR NEW."description" IS DISTINCT FROM OLD."description"
      OR NEW."disclaimer" IS DISTINCT FROM OLD."disclaimer"
      OR NEW."published_at" IS DISTINCT FROM OLD."published_at"
      OR (OLD."status" = 'RETIRED' AND NEW."status" IS DISTINCT FROM 'RETIRED')
      OR (OLD."status" = 'PUBLISHED' AND NEW."status" NOT IN ('PUBLISHED', 'RETIRED'))
    THEN
      RAISE EXCEPTION 'Published or retired questionnaire version % is immutable', OLD."id";
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "assessment_questionnaires_immutability_trg"
  BEFORE UPDATE OR DELETE ON "assessment_questionnaires"
  FOR EACH ROW EXECUTE FUNCTION enforce_questionnaire_immutability();

-- Trigger: Questions belonging to a PUBLISHED / RETIRED questionnaire cannot be mutated
CREATE OR REPLACE FUNCTION enforce_question_immutability()
RETURNS TRIGGER AS $$
DECLARE
  target_q_id UUID;
  parent_status "AssessmentQuestionnaireStatus";
BEGIN
  target_q_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."questionnaire_id" ELSE NEW."questionnaire_id" END;
  SELECT "status" INTO parent_status FROM "assessment_questionnaires" WHERE "id" = target_q_id;
  IF parent_status IN ('PUBLISHED', 'RETIRED') THEN
    RAISE EXCEPTION 'Cannot modify questions of published or retired questionnaire %', target_q_id;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."questionnaire_id" IS DISTINCT FROM NEW."questionnaire_id" THEN
    SELECT "status" INTO parent_status FROM "assessment_questionnaires" WHERE "id" = OLD."questionnaire_id";
    IF parent_status IN ('PUBLISHED', 'RETIRED') THEN
      RAISE EXCEPTION 'Cannot move question away from published or retired questionnaire %', OLD."questionnaire_id";
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "assessment_questions_immutability_trg"
  BEFORE INSERT OR UPDATE OR DELETE ON "assessment_questions"
  FOR EACH ROW EXECUTE FUNCTION enforce_question_immutability();

-- Trigger: Options belonging to a PUBLISHED / RETIRED questionnaire cannot be mutated
CREATE OR REPLACE FUNCTION enforce_option_immutability()
RETURNS TRIGGER AS $$
DECLARE
  target_question_id UUID;
  parent_status "AssessmentQuestionnaireStatus";
BEGIN
  target_question_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."question_id" ELSE NEW."question_id" END;
  SELECT qn."status" INTO parent_status
  FROM "assessment_questions" q
  JOIN "assessment_questionnaires" qn ON qn."id" = q."questionnaire_id"
  WHERE q."id" = target_question_id;
  IF parent_status IN ('PUBLISHED', 'RETIRED') THEN
    RAISE EXCEPTION 'Cannot modify options of published or retired questionnaire question %', target_question_id;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."question_id" IS DISTINCT FROM NEW."question_id" THEN
    SELECT qn."status" INTO parent_status
    FROM "assessment_questions" q
    JOIN "assessment_questionnaires" qn ON qn."id" = q."questionnaire_id"
    WHERE q."id" = OLD."question_id";
    IF parent_status IN ('PUBLISHED', 'RETIRED') THEN
      RAISE EXCEPTION 'Cannot move option away from published or retired questionnaire question %', OLD."question_id";
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "assessment_options_immutability_trg"
  BEFORE INSERT OR UPDATE OR DELETE ON "assessment_options"
  FOR EACH ROW EXECUTE FUNCTION enforce_option_immutability();

-- Trigger: Completed / Abandoned assessment attempts cannot revert or change ownership/version
-- (DELETE remains allowed so user account deletion cascades cleanly.)
CREATE OR REPLACE FUNCTION enforce_attempt_terminal_immutability()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."user_id" IS DISTINCT FROM OLD."user_id"
    OR NEW."questionnaire_id" IS DISTINCT FROM OLD."questionnaire_id"
    OR NEW."questionnaire_version" IS DISTINCT FROM OLD."questionnaire_version"
  THEN
    RAISE EXCEPTION 'Assessment attempt ownership and questionnaire version are immutable';
  END IF;
  IF OLD."status" IN ('COMPLETED', 'ABANDONED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'Cannot change status of terminal assessment attempt %', OLD."id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "assessment_attempts_terminal_immutability_trg"
  BEFORE UPDATE ON "assessment_attempts"
  FOR EACH ROW EXECUTE FUNCTION enforce_attempt_terminal_immutability();

-- Trigger: Answers cannot be added or modified once their attempt is COMPLETED or ABANDONED
-- (DELETE remains allowed for user account deletion cascade.)
CREATE OR REPLACE FUNCTION enforce_answer_attempt_in_progress()
RETURNS TRIGGER AS $$
DECLARE
  attempt_status "AssessmentAttemptStatus";
BEGIN
  SELECT "status" INTO attempt_status FROM "assessment_attempts" WHERE "id" = NEW."attempt_id";
  IF attempt_status IS NULL OR attempt_status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'Cannot modify answers for non-IN_PROGRESS assessment attempt %', NEW."attempt_id";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "assessment_answers_in_progress_trg"
  BEFORE INSERT OR UPDATE ON "assessment_answers"
  FOR EACH ROW EXECUTE FUNCTION enforce_answer_attempt_in_progress();
