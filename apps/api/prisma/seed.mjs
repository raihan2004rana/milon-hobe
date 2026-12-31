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
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
