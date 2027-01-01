-- AlterTable
ALTER TABLE "assessment_questions" ADD COLUMN     "max_selections" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "min_selections" INTEGER NOT NULL DEFAULT 1;

-- Custom CHECK constraint enforcing valid per-question selection bounds
ALTER TABLE "assessment_questions"
  ADD CONSTRAINT "assessment_questions_selection_bounds_check"
  CHECK (
    "min_selections" >= 0
    AND "max_selections" >= 1
    AND "max_selections" >= "min_selections"
    AND "max_selections" <= 5
  );
