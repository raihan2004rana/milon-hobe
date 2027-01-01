import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import pg from 'pg';

const CURATED_INTERESTS = [
  // ARTS_CULTURE
  { slug: 'photography', label: 'Photography', category: 'ARTS_CULTURE', sortOrder: 1 },
  { slug: 'painting', label: 'Painting & Drawing', category: 'ARTS_CULTURE', sortOrder: 2 },
  { slug: 'architecture', label: 'Architecture', category: 'ARTS_CULTURE', sortOrder: 3 },
  { slug: 'museums', label: 'Museums & History', category: 'ARTS_CULTURE', sortOrder: 4 },
  { slug: 'writing', label: 'Creative Writing', category: 'ARTS_CULTURE', sortOrder: 5 },
  // MUSIC_FILM
  { slug: 'indie_music', label: 'Indie Music', category: 'MUSIC_FILM', sortOrder: 1 },
  { slug: 'classical_music', label: 'Classical Music', category: 'MUSIC_FILM', sortOrder: 2 },
  { slug: 'cinema', label: 'World Cinema', category: 'MUSIC_FILM', sortOrder: 3 },
  { slug: 'documentaries', label: 'Documentaries', category: 'MUSIC_FILM', sortOrder: 4 },
  { slug: 'podcasts', label: 'Podcasts', category: 'MUSIC_FILM', sortOrder: 5 },
  // BOOKS_LEARNING
  { slug: 'literature', label: 'Literature', category: 'BOOKS_LEARNING', sortOrder: 1 },
  { slug: 'philosophy', label: 'Philosophy', category: 'BOOKS_LEARNING', sortOrder: 2 },
  { slug: 'psychology', label: 'Psychology', category: 'BOOKS_LEARNING', sortOrder: 3 },
  { slug: 'languages', label: 'Language Learning', category: 'BOOKS_LEARNING', sortOrder: 4 },
  { slug: 'science', label: 'Science & Astronomy', category: 'BOOKS_LEARNING', sortOrder: 5 },
  // FOOD_TRAVEL
  { slug: 'cooking', label: 'Home Cooking', category: 'FOOD_TRAVEL', sortOrder: 1 },
  { slug: 'coffee_tea', label: 'Coffee & Tea Culture', category: 'FOOD_TRAVEL', sortOrder: 2 },
  { slug: 'street_food', label: 'Street Food', category: 'FOOD_TRAVEL', sortOrder: 3 },
  { slug: 'slow_travel', label: 'Slow Travel', category: 'FOOD_TRAVEL', sortOrder: 4 },
  { slug: 'cultural_exchange', label: 'Cultural Exchange', category: 'FOOD_TRAVEL', sortOrder: 5 },
  // SPORTS_OUTDOORS
  { slug: 'hiking', label: 'Hiking & Nature', category: 'SPORTS_OUTDOORS', sortOrder: 1 },
  { slug: 'cycling', label: 'Cycling', category: 'SPORTS_OUTDOORS', sortOrder: 2 },
  { slug: 'running', label: 'Running', category: 'SPORTS_OUTDOORS', sortOrder: 3 },
  { slug: 'football', label: 'Football', category: 'SPORTS_OUTDOORS', sortOrder: 4 },
  { slug: 'cricket', label: 'Cricket', category: 'SPORTS_OUTDOORS', sortOrder: 5 },
  // TECH_GAMING
  { slug: 'programming', label: 'Software & Coding', category: 'TECH_GAMING', sortOrder: 1 },
  { slug: 'design_ux', label: 'Product & UX Design', category: 'TECH_GAMING', sortOrder: 2 },
  { slug: 'board_games', label: 'Board Games', category: 'TECH_GAMING', sortOrder: 3 },
  { slug: 'chess', label: 'Chess', category: 'TECH_GAMING', sortOrder: 4 },
  { slug: 'indie_games', label: 'Indie Video Games', category: 'TECH_GAMING', sortOrder: 5 },
  // WELLNESS_LIFESTYLE
  {
    slug: 'mindfulness',
    label: 'Mindfulness & Calm',
    category: 'WELLNESS_LIFESTYLE',
    sortOrder: 1,
  },
  { slug: 'yoga', label: 'Yoga & Mobility', category: 'WELLNESS_LIFESTYLE', sortOrder: 2 },
  { slug: 'journaling', label: 'Journaling', category: 'WELLNESS_LIFESTYLE', sortOrder: 3 },
  { slug: 'minimalism', label: 'Minimalism', category: 'WELLNESS_LIFESTYLE', sortOrder: 4 },
  { slug: 'gardening', label: 'Gardening & Plants', category: 'WELLNESS_LIFESTYLE', sortOrder: 5 },
  // SOCIAL_CAUSES
  { slug: 'volunteering', label: 'Volunteering', category: 'SOCIAL_CAUSES', sortOrder: 1 },
  { slug: 'sustainability', label: 'Sustainability', category: 'SOCIAL_CAUSES', sortOrder: 2 },
  { slug: 'education_access', label: 'Education Access', category: 'SOCIAL_CAUSES', sortOrder: 3 },
  { slug: 'animal_welfare', label: 'Animal Welfare', category: 'SOCIAL_CAUSES', sortOrder: 4 },
  {
    slug: 'community_building',
    label: 'Community Building',
    category: 'SOCIAL_CAUSES',
    sortOrder: 5,
  },
];

// Non-clinical social-discovery personality dimensions (never diagnostic).
const PERSONALITY_DIMENSIONS = [
  {
    key: 'communication_style',
    displayName: 'Communication Style',
    description:
      'How you prefer to exchange thoughts, listen, and pace conversations with new people.',
    sortOrder: 1,
  },
  {
    key: 'social_energy',
    displayName: 'Social Energy',
    description:
      'Whether you feel energized by quiet one-to-one moments or lively social settings.',
    sortOrder: 2,
  },
  {
    key: 'curiosity_openness',
    displayName: 'Curiosity & Openness',
    description:
      'Your interest in exploring unfamiliar ideas, cultures, perspectives, and creative topics.',
    sortOrder: 3,
  },
  {
    key: 'planning_structure',
    displayName: 'Planning & Rhythm',
    description:
      'How you balance thoughtful planning with spontaneous, flexible shared experiences.',
    sortOrder: 4,
  },
  {
    key: 'empathy_collaboration',
    displayName: 'Empathy & Collaboration',
    description:
      'How you approach mutual understanding, compromise, and shared support in connections.',
    sortOrder: 5,
  },
];

const CORE_QUESTIONNAIRE_KEY = 'milon_discovery_core';
const CORE_QUESTIONNAIRE_VERSION = 1;
const CORE_DISCLAIMER =
  'This reflection is designed solely for social discovery on Milon Hobe. It is not a clinical, psychological, or medical assessment, and scores never guarantee relationship compatibility.';

const LIKERT_5_OPTIONS = [
  { optionKey: 'strongly_disagree', label: 'Strongly disagree', displayOrder: 1, scoreValue: 1 },
  { optionKey: 'disagree', label: 'Disagree', displayOrder: 2, scoreValue: 2 },
  { optionKey: 'neutral', label: 'Neutral', displayOrder: 3, scoreValue: 3 },
  { optionKey: 'agree', label: 'Agree', displayOrder: 4, scoreValue: 4 },
  { optionKey: 'strongly_agree', label: 'Strongly agree', displayOrder: 5, scoreValue: 5 },
];

const V1_QUESTIONS = [
  {
    questionKey: 'comm_01',
    dimensionKey: 'communication_style',
    prompt: 'I enjoy thoughtful, unhurried conversations more than rapid small talk.',
    questionType: 'LIKERT_5',
    displayOrder: 1,
    scoringWeight: 1.0,
    reverseScored: false,
    options: LIKERT_5_OPTIONS,
  },
  {
    questionKey: 'comm_02',
    dimensionKey: 'communication_style',
    prompt: 'When meeting someone new, I prefer checking in through:',
    questionType: 'SINGLE_CHOICE',
    displayOrder: 2,
    scoringWeight: 1.0,
    reverseScored: false,
    options: [
      { optionKey: 'short_notes', label: 'Brief everyday updates', displayOrder: 1, scoreValue: 2 },
      {
        optionKey: 'balanced_mix',
        label: 'A balance of quick notes and deeper talks',
        displayOrder: 2,
        scoreValue: 3.5,
      },
      {
        optionKey: 'deep_letters',
        label: 'Longer, reflective messages',
        displayOrder: 3,
        scoreValue: 5,
      },
    ],
  },
  {
    questionKey: 'social_01',
    dimensionKey: 'social_energy',
    prompt: 'Quiet one-to-one catch-ups leave me more energized than large gatherings.',
    questionType: 'LIKERT_5',
    displayOrder: 3,
    scoringWeight: 1.0,
    reverseScored: true,
    options: LIKERT_5_OPTIONS,
  },
  {
    questionKey: 'social_02',
    dimensionKey: 'social_energy',
    prompt: 'Which social settings feel most natural to you? (Select up to 2)',
    questionType: 'MULTI_CHOICE',
    displayOrder: 4,
    minSelections: 1,
    maxSelections: 2,
    scoringWeight: 1.0,
    reverseScored: false,
    options: [
      {
        optionKey: 'cafe_one_on_one',
        label: 'Quiet cafe conversations',
        displayOrder: 1,
        scoreValue: 2,
      },
      {
        optionKey: 'creative_workshop',
        label: 'Small creative workshops or clubs',
        displayOrder: 2,
        scoreValue: 3.5,
      },
      {
        optionKey: 'community_event',
        label: 'Lively community events or meetups',
        displayOrder: 3,
        scoreValue: 5,
      },
    ],
  },
  {
    questionKey: 'curiosity_01',
    dimensionKey: 'curiosity_openness',
    prompt: 'I genuinely enjoy learning how people from different cultures view everyday life.',
    questionType: 'LIKERT_5',
    displayOrder: 5,
    scoringWeight: 1.0,
    reverseScored: false,
    options: LIKERT_5_OPTIONS,
  },
  {
    questionKey: 'curiosity_02',
    dimensionKey: 'curiosity_openness',
    prompt: 'I often explore new books, music, films, or hobbies outside my usual routine.',
    questionType: 'LIKERT_5',
    displayOrder: 6,
    scoringWeight: 1.0,
    reverseScored: false,
    options: LIKERT_5_OPTIONS,
  },
  {
    questionKey: 'plan_01',
    dimensionKey: 'planning_structure',
    prompt: 'I feel most comfortable when plans are agreed upon ahead of time.',
    questionType: 'LIKERT_5',
    displayOrder: 7,
    scoringWeight: 1.0,
    reverseScored: false,
    options: LIKERT_5_OPTIONS,
  },
  {
    questionKey: 'plan_02',
    dimensionKey: 'planning_structure',
    prompt: 'When planning a free weekend, I usually lean toward:',
    questionType: 'SINGLE_CHOICE',
    displayOrder: 8,
    scoringWeight: 1.0,
    reverseScored: false,
    options: [
      { optionKey: 'spontaneous', label: 'Deciding in the moment', displayOrder: 1, scoreValue: 1 },
      {
        optionKey: 'loose_outline',
        label: 'A loose idea with room to adapt',
        displayOrder: 2,
        scoreValue: 3,
      },
      {
        optionKey: 'clear_schedule',
        label: 'A clear plan laid out in advance',
        displayOrder: 3,
        scoreValue: 5,
      },
    ],
  },
  {
    questionKey: 'empathy_01',
    dimensionKey: 'empathy_collaboration',
    prompt:
      'When opinions differ, I try to understand the other person’s perspective before replying.',
    questionType: 'LIKERT_5',
    displayOrder: 9,
    scoringWeight: 1.0,
    reverseScored: false,
    options: LIKERT_5_OPTIONS,
  },
  {
    questionKey: 'empathy_02',
    dimensionKey: 'empathy_collaboration',
    prompt: 'Clear boundaries and mutual kindness matter more to me than agreeing on everything.',
    questionType: 'LIKERT_5',
    displayOrder: 10,
    scoringWeight: 1.0,
    reverseScored: false,
    options: LIKERT_5_OPTIONS,
  },
];

async function seedPersonalityFoundation(prisma) {
  const dimensionIdByKey = new Map();
  for (const dim of PERSONALITY_DIMENSIONS) {
    const row = await prisma.personalityDimension.upsert({
      where: { key: dim.key },
      update: {
        displayName: dim.displayName,
        description: dim.description,
        sortOrder: dim.sortOrder,
        isActive: true,
      },
      create: dim,
    });
    dimensionIdByKey.set(row.key, row.id);
  }

  // Published questionnaires are strictly immutable via PostgreSQL triggers.
  // Skip content writes if v1 already exists in PUBLISHED or RETIRED state.
  const existing = await prisma.assessmentQuestionnaire.findUnique({
    where: {
      key_version: {
        key: CORE_QUESTIONNAIRE_KEY,
        version: CORE_QUESTIONNAIRE_VERSION,
      },
    },
  });

  if (existing && (existing.status === 'PUBLISHED' || existing.status === 'RETIRED')) {
    console.log(
      `Questionnaire ${CORE_QUESTIONNAIRE_KEY} v${CORE_QUESTIONNAIRE_VERSION} already ${existing.status}; skipped immutable content.`,
    );
    return;
  }

  await prisma.$transaction(async (tx) => {
    const questionnaire =
      existing ??
      (await tx.assessmentQuestionnaire.create({
        data: {
          key: CORE_QUESTIONNAIRE_KEY,
          version: CORE_QUESTIONNAIRE_VERSION,
          title: 'Milon Hobe Core Reflection',
          description:
            'A concise, non-clinical reflection covering communication style, social energy, curiosity, planning rhythm, and empathy.',
          disclaimer: CORE_DISCLAIMER,
          status: 'DRAFT',
        },
      }));

    for (const q of V1_QUESTIONS) {
      const dimensionId = dimensionIdByKey.get(q.dimensionKey);
      if (!dimensionId) {
        throw new Error(`Missing dimension ${q.dimensionKey}`);
      }
      const question = await tx.assessmentQuestion.upsert({
        where: {
          questionnaireId_questionKey: {
            questionnaireId: questionnaire.id,
            questionKey: q.questionKey,
          },
        },
        update: {
          dimensionId,
          prompt: q.prompt,
          questionType: q.questionType,
          displayOrder: q.displayOrder,
          minSelections: q.minSelections ?? 1,
          maxSelections: q.maxSelections ?? (q.questionType === 'MULTI_CHOICE' ? 5 : 1),
          scoringWeight: q.scoringWeight,
          reverseScored: q.reverseScored,
          isRequired: true,
          isActive: true,
        },
        create: {
          questionnaireId: questionnaire.id,
          dimensionId,
          questionKey: q.questionKey,
          prompt: q.prompt,
          questionType: q.questionType,
          displayOrder: q.displayOrder,
          minSelections: q.minSelections ?? 1,
          maxSelections: q.maxSelections ?? (q.questionType === 'MULTI_CHOICE' ? 5 : 1),
          scoringWeight: q.scoringWeight,
          reverseScored: q.reverseScored,
          isRequired: true,
          isActive: true,
        },
      });

      for (const opt of q.options) {
        await tx.assessmentOption.upsert({
          where: {
            questionId_optionKey: {
              questionId: question.id,
              optionKey: opt.optionKey,
            },
          },
          update: {
            label: opt.label,
            displayOrder: opt.displayOrder,
            scoreValue: opt.scoreValue,
          },
          create: {
            questionId: question.id,
            optionKey: opt.optionKey,
            label: opt.label,
            displayOrder: opt.displayOrder,
            scoreValue: opt.scoreValue,
          },
        });
      }
    }

    // Publish ONLY after all questions and options are persisted atomically.
    await tx.assessmentQuestionnaire.update({
      where: { id: questionnaire.id },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
  });

  console.log(
    `Seeded ${PERSONALITY_DIMENSIONS.length} personality dimensions and published ${CORE_QUESTIONNAIRE_KEY} v${CORE_QUESTIONNAIRE_VERSION} (${V1_QUESTIONS.length} questions).`,
  );
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to run the seed script.');
  }

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    for (const item of CURATED_INTERESTS) {
      await prisma.interest.upsert({
        where: { slug: item.slug },
        update: {
          label: item.label,
          category: item.category,
          sortOrder: item.sortOrder,
          isActive: true,
        },
        create: item,
      });
    }

    const total = await prisma.interest.count({ where: { isActive: true } });
    console.log(`Seeded ${CURATED_INTERESTS.length} curated interests (active total: ${total}).`);

    await seedPersonalityFoundation(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
