-- CreateEnum
CREATE TYPE "ProfileVisibility" AS ENUM ('PUBLIC', 'SIGNED_IN_ONLY', 'HIDDEN');

-- CreateEnum
CREATE TYPE "LanguageProficiency" AS ENUM ('BASIC', 'CONVERSATIONAL', 'FLUENT', 'NATIVE');

-- CreateEnum
CREATE TYPE "InterestCategory" AS ENUM ('ARTS_CULTURE', 'MUSIC_FILM', 'BOOKS_LEARNING', 'FOOD_TRAVEL', 'SPORTS_OUTDOORS', 'TECH_GAMING', 'WELLNESS_LIFESTYLE', 'SOCIAL_CAUSES');

-- AlterTable
ALTER TABLE "user_profiles" ADD COLUMN     "onboarding_completed_at" TIMESTAMP(3),
ADD COLUMN     "onboarding_step" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "profile_visibility" "ProfileVisibility" NOT NULL DEFAULT 'HIDDEN',
ADD COLUMN     "show_bio" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "show_country" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "show_interests" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "interests" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(50) NOT NULL,
    "label" VARCHAR(60) NOT NULL,
    "category" "InterestCategory" NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_interests" (
    "user_id" UUID NOT NULL,
    "interest_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_interests_pkey" PRIMARY KEY ("user_id","interest_id")
);

-- CreateTable
CREATE TABLE "user_languages" (
    "user_id" UUID NOT NULL,
    "language_code" VARCHAR(16) NOT NULL,
    "proficiency" "LanguageProficiency" NOT NULL DEFAULT 'CONVERSATIONAL',
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_languages_pkey" PRIMARY KEY ("user_id","language_code")
);

-- CreateTable
CREATE TABLE "user_connection_preferences" (
    "user_id" UUID NOT NULL,
    "global_discovery" BOOLEAN NOT NULL DEFAULT true,
    "preferred_country_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferred_language_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferred_min_age" INTEGER NOT NULL DEFAULT 18,
    "preferred_max_age" INTEGER,
    "preferred_gender_identities" "GenderIdentity"[] DEFAULT ARRAY[]::"GenderIdentity"[],
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_connection_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "interests_slug_key" ON "interests"("slug");

-- CreateIndex
CREATE INDEX "interests_category_is_active_sort_order_idx" ON "interests"("category", "is_active", "sort_order");

-- CreateIndex
CREATE INDEX "user_interests_interest_id_idx" ON "user_interests"("interest_id");

-- CreateIndex
CREATE INDEX "user_profiles_profile_visibility_is_discoverable_idx" ON "user_profiles"("profile_visibility", "is_discoverable");

-- AddForeignKey
ALTER TABLE "user_interests" ADD CONSTRAINT "user_interests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_interests" ADD CONSTRAINT "user_interests_interest_id_fkey" FOREIGN KEY ("interest_id") REFERENCES "interests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_languages" ADD CONSTRAINT "user_languages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_connection_preferences" ADD CONSTRAINT "user_connection_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Custom PostgreSQL integrity constraints (Phase 03 hardening)

ALTER TABLE "user_profiles"
  ADD CONSTRAINT "user_profiles_onboarding_step_range_check"
  CHECK ("onboarding_step" >= 0 AND "onboarding_step" <= 4);

ALTER TABLE "interests"
  ADD CONSTRAINT "interests_slug_format_check"
  CHECK ("slug" ~ '^[a-z0-9_]{2,50}$');

ALTER TABLE "user_connection_preferences"
  ADD CONSTRAINT "user_connection_preferences_min_age_check"
  CHECK ("preferred_min_age" >= 18 AND "preferred_min_age" <= 120);

ALTER TABLE "user_connection_preferences"
  ADD CONSTRAINT "user_connection_preferences_max_age_check"
  CHECK ("preferred_max_age" IS NULL OR ("preferred_max_age" >= "preferred_min_age" AND "preferred_max_age" <= 120));

CREATE UNIQUE INDEX "user_languages_single_primary_idx"
  ON "user_languages" ("user_id")
  WHERE "is_primary" = true;
