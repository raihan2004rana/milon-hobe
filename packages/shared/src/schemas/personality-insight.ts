import { z } from 'zod';
import {
  AI_INSIGHT_LIMITS,
  AI_INSIGHT_SOURCES,
  AI_INSIGHT_STATUSES,
  ASSESSMENT_KEY_REGEX,
  ASSESSMENT_LIMITS,
  CORE_PERSONALITY_DIMENSIONS,
} from '../constants/personality';

const KeySchema = z
  .string()
  .trim()
  .regex(ASSESSMENT_KEY_REGEX, 'Key must use lowercase letters, numbers, and underscores');

const VersionTagSchema = z.string().trim().min(1).max(ASSESSMENT_LIMITS.algorithmVersionMaxLength);

/**
 * Strict empty request bodies reject client-supplied userId, peerUserId,
 * raw scores, prompts, system instructions, or any unexpected property.
 */
export const GeneratePersonalityInsightRequestSchema = z.strictObject({});
export type GeneratePersonalityInsightRequest = z.infer<
  typeof GeneratePersonalityInsightRequestSchema
>;

export const GenerateMatchingInsightRequestSchema = z.strictObject({});
export type GenerateMatchingInsightRequest = z.infer<typeof GenerateMatchingInsightRequestSchema>;

export const MatchingSessionIdParamSchema = z.strictObject({
  sessionId: z.string().uuid('Invalid matching session ID'),
});
export type MatchingSessionIdParam = z.infer<typeof MatchingSessionIdParamSchema>;

export const PersonalityInsightItemSchema = z.strictObject({
  dimensionKey: z.enum(CORE_PERSONALITY_DIMENSIONS),
  title: z.string().trim().min(3).max(AI_INSIGHT_LIMITS.maxTitleLength),
  reflection: z.string().trim().min(10).max(AI_INSIGHT_LIMITS.maxReflectionLength),
});
export type PersonalityInsightItem = z.infer<typeof PersonalityInsightItemSchema>;

/**
 * Strict structured output schema enforced on BOTH external AI providers and
 * the deterministic template fallback. Structurally excludes numeric scores,
 * clinical labels, raw answers, and sensitive attributes.
 */
export const PersonalityInsightOutputSchema = z.strictObject({
  summary: z.string().trim().min(15).max(AI_INSIGHT_LIMITS.maxSummaryLength),
  insights: z.array(PersonalityInsightItemSchema).min(1).max(AI_INSIGHT_LIMITS.maxPersonalityItems),
  reflectionPrompts: z
    .array(z.string().trim().min(10).max(AI_INSIGHT_LIMITS.maxPromptLength))
    .min(0)
    .max(AI_INSIGHT_LIMITS.maxDiscussionPrompts),
});
export type PersonalityInsightOutput = z.infer<typeof PersonalityInsightOutputSchema>;

export const PersonalityInsightResponseSchema = z.strictObject({
  status: z.enum(AI_INSIGHT_STATUSES),
  source: z.enum(AI_INSIGHT_SOURCES).nullable(),
  promptVersion: VersionTagSchema,
  templateVersion: VersionTagSchema.nullable(),
  questionnaireKey: KeySchema,
  questionnaireVersion: z.number().int().min(1),
  scoringAlgorithmVersion: VersionTagSchema,
  disclaimer: z.string().trim().min(10).max(500),
  data: PersonalityInsightOutputSchema.nullable(),
  message: z.string().trim().min(1).max(AI_INSIGHT_LIMITS.maxMessageLength).nullable(),
});
export type PersonalityInsightResponse = z.infer<typeof PersonalityInsightResponseSchema>;

export const MatchingInsightHighlightSchema = z.strictObject({
  dimensionKey: z.enum(CORE_PERSONALITY_DIMENSIONS),
  theme: z.string().trim().min(3).max(AI_INSIGHT_LIMITS.maxTitleLength),
  observation: z.string().trim().min(10).max(AI_INSIGHT_LIMITS.maxReflectionLength),
  conversationStarter: z.string().trim().min(10).max(AI_INSIGHT_LIMITS.maxPromptLength),
});
export type MatchingInsightHighlight = z.infer<typeof MatchingInsightHighlightSchema>;

/**
 * Strict structured output schema for authorized pairwise matching insights.
 * Never includes overall compatibility scores, raw dimension scores,
 * individual user profiles, or sensitive attributes.
 */
export const MatchingInsightOutputSchema = z.strictObject({
  summary: z.string().trim().min(15).max(AI_INSIGHT_LIMITS.maxSummaryLength),
  highlights: z
    .array(MatchingInsightHighlightSchema)
    .min(1)
    .max(AI_INSIGHT_LIMITS.maxMatchingHighlights),
  discussionPrompts: z
    .array(z.string().trim().min(10).max(AI_INSIGHT_LIMITS.maxPromptLength))
    .min(0)
    .max(AI_INSIGHT_LIMITS.maxDiscussionPrompts),
});
export type MatchingInsightOutput = z.infer<typeof MatchingInsightOutputSchema>;

export const MatchingInsightResponseSchema = z.strictObject({
  status: z.enum(AI_INSIGHT_STATUSES),
  source: z.enum(AI_INSIGHT_SOURCES).nullable(),
  promptVersion: VersionTagSchema,
  templateVersion: VersionTagSchema.nullable(),
  compatibilityAlgorithmVersion: VersionTagSchema.nullable(),
  disclaimer: z.string().trim().min(10).max(500),
  data: MatchingInsightOutputSchema.nullable(),
  message: z.string().trim().min(1).max(AI_INSIGHT_LIMITS.maxMessageLength).nullable(),
});
export type MatchingInsightResponse = z.infer<typeof MatchingInsightResponseSchema>;
