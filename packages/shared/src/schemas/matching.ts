import { z } from 'zod';
import {
  MATCHING_DEFAULTS,
  MATCHING_HISTORY_OUTCOMES,
  MATCHING_SESSION_STATUSES,
  NON_TERMINAL_MATCHING_STATUSES,
} from '../constants/matching';
import { HandleSchema } from './auth';
import { PublicProfileViewSchema } from './profile';

export const MatchingSessionIdSchema = z.string().uuid('Invalid matching session ID');
export type MatchingSessionId = z.infer<typeof MatchingSessionIdSchema>;

export const MatchingSessionStatusSchema = z.enum(MATCHING_SESSION_STATUSES);

/**
 * Safe peer card returned during a match.
 * Reuses the strict public-safe projection so private attributes, email, DOB,
 * gender identity, sexual orientation, preferences, and internal UUIDs can never appear.
 */
export const MatchingPeerCardSchema = PublicProfileViewSchema;
export type MatchingPeerCard = z.infer<typeof MatchingPeerCardSchema>;

/**
 * Strict empty body for queue entry — rejects caller-supplied IDs, roles, or private overrides.
 */
export const JoinMatchingQueueRequestSchema = z.strictObject({});
export type JoinMatchingQueueRequest = z.infer<typeof JoinMatchingQueueRequestSchema>;

export const JoinMatchingQueueResponseSchema = z.strictObject({
  sessionId: MatchingSessionIdSchema,
  status: z.enum(NON_TERMINAL_MATCHING_STATUSES),
  expiresAt: z.string().datetime(),
  peer: MatchingPeerCardSchema.optional(),
});
export type JoinMatchingQueueResponse = z.infer<typeof JoinMatchingQueueResponseSchema>;

export const MatchingStatusIdleResponseSchema = z.strictObject({
  state: z.literal('IDLE'),
});

export const MatchingStatusActiveResponseSchema = z.strictObject({
  state: z.enum(NON_TERMINAL_MATCHING_STATUSES),
  sessionId: MatchingSessionIdSchema,
  expiresAt: z.string().datetime(),
  selfAccepted: z.boolean(),
  peerAccepted: z.boolean(),
  peer: MatchingPeerCardSchema.optional(),
});

export const MatchingStatusResponseSchema = z.discriminatedUnion('state', [
  MatchingStatusIdleResponseSchema,
  MatchingStatusActiveResponseSchema,
]);
export type MatchingStatusResponse = z.infer<typeof MatchingStatusResponseSchema>;

export const MatchingSessionActionRequestSchema = z.strictObject({
  sessionId: MatchingSessionIdSchema,
});
export type MatchingSessionActionRequest = z.infer<typeof MatchingSessionActionRequestSchema>;

export const MatchingActionResponseSchema = z.strictObject({
  sessionId: MatchingSessionIdSchema,
  status: MatchingSessionStatusSchema,
  expiresAt: z.string().datetime().optional(),
});
export type MatchingActionResponse = z.infer<typeof MatchingActionResponseSchema>;

export const CancelMatchingQueueResponseSchema = z.strictObject({
  cancelled: z.boolean(),
  sessionId: MatchingSessionIdSchema.optional(),
});
export type CancelMatchingQueueResponse = z.infer<typeof CancelMatchingQueueResponseSchema>;

export const MatchingHistoryQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MATCHING_DEFAULTS.historyMaxLimit)
    .default(MATCHING_DEFAULTS.historyDefaultLimit),
  cursor: z.string().uuid('Invalid cursor').optional(),
});
export type MatchingHistoryQuery = z.infer<typeof MatchingHistoryQuerySchema>;

export const MatchingHistoryItemSchema = z.strictObject({
  sessionId: MatchingSessionIdSchema,
  outcome: z.enum(MATCHING_HISTORY_OUTCOMES),
  endedAt: z.string().datetime(),
  peerHandle: z.string(),
  peerDisplayName: z.string(),
});
export type MatchingHistoryItem = z.infer<typeof MatchingHistoryItemSchema>;

export const MatchingHistoryResponseSchema = z.strictObject({
  items: z.array(MatchingHistoryItemSchema),
  nextCursor: z.string().uuid().nullable(),
});
export type MatchingHistoryResponse = z.infer<typeof MatchingHistoryResponseSchema>;

export const BlockUserRequestSchema = z.strictObject({
  handle: HandleSchema,
});
export type BlockUserRequest = z.infer<typeof BlockUserRequestSchema>;

export const BlockedUserItemSchema = z.strictObject({
  handle: z.string(),
  displayName: z.string(),
  blockedAt: z.string().datetime(),
});
export type BlockedUserItem = z.infer<typeof BlockedUserItemSchema>;

export const BlockedUsersResponseSchema = z.strictObject({
  items: z.array(BlockedUserItemSchema),
});
export type BlockedUsersResponse = z.infer<typeof BlockedUsersResponseSchema>;
