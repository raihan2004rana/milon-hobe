import {
  CORE_PERSONALITY_DIMENSIONS,
  DETERMINISTIC_FALLBACK_VERSION,
  type CorePersonalityDimensionKey,
  type MatchingInsightHighlight,
  type MatchingInsightOutput,
  type MatchingSimilarityBand,
  type PersonalityInsightItem,
  type PersonalityInsightOutput,
  type PersonalityQualitativeBand,
} from '@milon-hobe/shared';
import type { MatchingBandPayload, PersonalityBandPayload } from './insight-payload.builder';

interface PersonalityTemplateEntry {
  readonly title: string;
  readonly byBand: Readonly<Record<PersonalityQualitativeBand, string>>;
  readonly reflectionPrompt: string;
}

interface MatchingTemplateEntry {
  readonly theme: string;
  readonly byBand: Readonly<Record<MatchingSimilarityBand, string>>;
  readonly starter: string;
}

const PERSONALITY_TEMPLATES: Readonly<
  Record<CorePersonalityDimensionKey, PersonalityTemplateEntry>
> = {
  communication_style: {
    title: 'Communication Style',
    byBand: {
      LEANING_LOW:
        'Your responses suggest you may prefer reflective pacing and taking time to organize thoughts before sharing.',
      BALANCED:
        'Your responses suggest you may adapt between direct conversations and more thoughtful, measured exchanges.',
      LEANING_HIGH:
        'Your responses suggest you may lean toward open, expressive conversations and sharing perspectives early.',
    },
    reflectionPrompt:
      'What pace of conversation helps you feel most heard when meeting someone new?',
  },
  social_energy: {
    title: 'Social Energy',
    byBand: {
      LEANING_LOW:
        'Your responses suggest you may appreciate calmer settings, smaller circles, or quiet recharge time between interactions.',
      BALANCED:
        'Your responses suggest you may enjoy a flexible mix of lively social moments and unhurried personal downtime.',
      LEANING_HIGH:
        'Your responses suggest you may feel energized by engaging conversations and connecting across varied social settings.',
    },
    reflectionPrompt: 'What kind of setting makes a first conversation feel relaxed for you?',
  },
  curiosity_openness: {
    title: 'Curiosity & Openness',
    byBand: {
      LEANING_LOW:
        'Your responses suggest you may value familiar ground, practical topics, and clear real-world experiences.',
      BALANCED:
        'Your responses suggest you may enjoy blending comfortable routines with occasional exploration of unfamiliar ideas.',
      LEANING_HIGH:
        'Your responses suggest you may enjoy exploring new perspectives, creative themes, and open-ended curiosity.',
    },
    reflectionPrompt: 'What topic or idea have you been curious to explore with someone lately?',
  },
  planning_structure: {
    title: 'Planning & Structure',
    byBand: {
      LEANING_LOW:
        'Your responses suggest you may prefer flexibility and leaving room for spontaneous plans as things unfold.',
      BALANCED:
        'Your responses suggest you may appreciate light structure while staying comfortable adjusting plans when needed.',
      LEANING_HIGH:
        'Your responses suggest you may value clear expectations, thoughtful planning, and predictable rhythm.',
    },
    reflectionPrompt:
      'Do you tend to feel more at ease with clear plans or keeping things flexible?',
  },
  empathy_collaboration: {
    title: 'Empathy & Collaboration',
    byBand: {
      LEANING_LOW:
        'Your responses suggest you may prefer clear boundaries and independent perspective-taking during discussions.',
      BALANCED:
        'Your responses suggest you may balance independent thinking with checking in on how others experience a moment.',
      LEANING_HIGH:
        'Your responses suggest you may naturally notice others’ perspectives and value collaborative, considerate exchanges.',
    },
    reflectionPrompt:
      'How do you like to show thoughtfulness when you see things differently from someone?',
  },
};

const MATCHING_TEMPLATES: Readonly<Record<CorePersonalityDimensionKey, MatchingTemplateEntry>> = {
  communication_style: {
    theme: 'Conversation Rhythm',
    byBand: {
      EXPLORE_DIFFERENCES:
        'Your questionnaire patterns suggest different pacing preferences in conversation, which can open space to learn how each of you feels most comfortable.',
      COMPLEMENTARY_BALANCE:
        'Your patterns suggest a blended mix of directness and reflection that may complement each other as you get to know one another.',
      STRONG_OVERLAP:
        'Your responses suggest broadly similar preferences around how you share thoughts and listen during conversations.',
    },
    starter: 'Do you usually enjoy jumping right into deep topics or easing in slowly?',
  },
  social_energy: {
    theme: 'Social Pace',
    byBand: {
      EXPLORE_DIFFERENCES:
        'You may enjoy different balances of quiet time and social activity; sharing expectations early can help keep things comfortable for both of you.',
      COMPLEMENTARY_BALANCE:
        'Your patterns point to complementary social rhythms that could make room for both lively chats and quieter catch-ups.',
      STRONG_OVERLAP:
        'Your responses suggest similar preferences around the pace and energy level of social interactions.',
    },
    starter: 'What does an ideal low-pressure weekend recharge look like for you?',
  },
  curiosity_openness: {
    theme: 'Shared Curiosity',
    byBand: {
      EXPLORE_DIFFERENCES:
        'One possible area to explore is how you each balance familiar routines with trying unfamiliar ideas or experiences.',
      COMPLEMENTARY_BALANCE:
        'Your responses suggest a thoughtful balance between grounded interests and openness to discovering new topics together.',
      STRONG_OVERLAP:
        'Your responses suggest overlapping curiosity levels, which may make it natural to trade stories and explore ideas.',
    },
    starter: 'What is something new you learned or tried recently that surprised you?',
  },
  planning_structure: {
    theme: 'Plans & Flexibility',
    byBand: {
      EXPLORE_DIFFERENCES:
        'Your questionnaire patterns suggest different preferences around structure and spontaneity, which can be worthwhile to talk through neutrally.',
      COMPLEMENTARY_BALANCE:
        'Your patterns suggest a flexible balance between organizing ahead and staying open to spontaneous moments.',
      STRONG_OVERLAP:
        'Your responses suggest similar comfort levels around planning ahead versus going with the flow.',
    },
    starter:
      'When making plans, do you prefer having details set or figuring things out along the way?',
  },
  empathy_collaboration: {
    theme: 'Perspective Sharing',
    byBand: {
      EXPLORE_DIFFERENCES:
        'Your patterns suggest different habits around collaboration and independence, offering a useful chance to ask what mutual respect looks like.',
      COMPLEMENTARY_BALANCE:
        'Your responses suggest complementary approaches to balancing personal perspective with collaborative dialogue.',
      STRONG_OVERLAP:
        'Your responses suggest broadly similar instincts around considering perspectives and collaborating thoughtfully.',
    },
    starter: 'What helps a conversation feel genuinely respectful to you?',
  },
};

export const FALLBACK_TEMPLATE_VERSION = DETERMINISTIC_FALLBACK_VERSION;

/**
 * Generates clearly non-clinical, template-based personality reflections purely from
 * qualitative bands. Always tagged by callers as DETERMINISTIC_FALLBACK (never AI_GENERATED).
 */
export function buildDeterministicPersonalityFallback(
  payload: PersonalityBandPayload,
): PersonalityInsightOutput {
  const insights: PersonalityInsightItem[] = [];
  const reflectionPrompts: string[] = [];

  for (const key of CORE_PERSONALITY_DIMENSIONS) {
    const band = payload.bands[key];
    if (!band) continue;
    const tpl = PERSONALITY_TEMPLATES[key];
    insights.push({
      dimensionKey: key,
      title: tpl.title,
      reflection: tpl.byBand[band],
    });
    if (reflectionPrompts.length < 3) {
      reflectionPrompts.push(tpl.reflectionPrompt);
    }
  }

  return {
    summary:
      'These template-based reflections summarize broad patterns from your completed assessment responses. Consider them starting points for personal curiosity rather than fixed labels.',
    insights,
    reflectionPrompts,
  };
}

/**
 * Generates neutral, respectful, template-based conversation notes purely from
 * shared similarity bands. Never reveals either participant's individual leaning
 * or raw score. Always tagged by callers as DETERMINISTIC_FALLBACK.
 */
export function buildDeterministicMatchingFallback(
  payload: MatchingBandPayload,
): MatchingInsightOutput {
  const highlights: MatchingInsightHighlight[] = [];
  const discussionPrompts: string[] = [];

  for (const key of CORE_PERSONALITY_DIMENSIONS) {
    const band = payload.bands[key];
    if (!band) continue;
    const tpl = MATCHING_TEMPLATES[key];
    highlights.push({
      dimensionKey: key,
      theme: tpl.theme,
      observation: tpl.byBand[band],
      conversationStarter: tpl.starter,
    });
    if (discussionPrompts.length < 3) {
      discussionPrompts.push(tpl.starter);
    }
  }

  return {
    summary:
      'These template-based notes highlight broad shared and complementary questionnaire patterns in your active match. Differences are normal and simply offer topics to explore respectfully.',
    highlights,
    discussionPrompts,
  };
}
