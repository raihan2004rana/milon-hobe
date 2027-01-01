import { z } from 'zod';
import {
  EXCLUSIVE_CONNECTION_ROLES,
  EXCLUSIVE_CONNECTION_STATUSES,
} from '../constants/connections';

/**
 * Strictly requires an existing legitimate matchingSessionId.
 * Rejects client-supplied recipientUserId, initiatorUserId, status, or ownership claims.
 */
export const CreateConnectionInvitationRequestSchema = z.strictObject({
  matchingSessionId: z.string().uuid('Invalid matching session ID'),
});
export type CreateConnectionInvitationRequest = z.infer<
  typeof CreateConnectionInvitationRequestSchema
>;

export const ConnectionIdParamSchema = z.strictObject({
  id: z.string().uuid('Invalid connection ID'),
});
export type ConnectionIdParam = z.infer<typeof ConnectionIdParamSchema>;

export const ConnectionSessionIdParamSchema = z.strictObject({
  sessionId: z.string().uuid('Invalid matching session ID'),
});
export type ConnectionSessionIdParam = z.infer<typeof ConnectionSessionIdParamSchema>;

export const ConnectionEmptyActionRequestSchema = z.strictObject({});
export type ConnectionEmptyActionRequest = z.infer<typeof ConnectionEmptyActionRequestSchema>;

/**
 * Public-safe peer projection respecting profile showCountry / showBio toggles.
 * Structurally omits userId, email, DOB, phone, gender identity, sexual orientation,
 * raw personality answers, and compatibility scores.
 */
export const ConnectionPeerSummarySchema = z.strictObject({
  handle: z.string().trim().min(1).max(30),
  displayName: z.string().trim().min(1).max(60),
  preferredLanguage: z.string().trim().min(2).max(16),
  countryCode: z.string().trim().length(2).optional(),
  bio: z.string().max(300).nullable().optional(),
});
export type ConnectionPeerSummary = z.infer<typeof ConnectionPeerSummarySchema>;

export const ExclusiveConnectionDtoSchema = z.strictObject({
  id: z.string().uuid(),
  matchingSessionId: z.string().uuid(),
  status: z.enum(EXCLUSIVE_CONNECTION_STATUSES),
  role: z.enum(EXCLUSIVE_CONNECTION_ROLES),
  peer: ConnectionPeerSummarySchema,
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  activatedAt: z.string().datetime().nullable(),
  declinedAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
  disclaimer: z.string().trim().min(10).max(500),
});
export type ExclusiveConnectionDto = z.infer<typeof ExclusiveConnectionDtoSchema>;

export const ConnectionListResponseSchema = z.strictObject({
  invitationsIncoming: z.array(ExclusiveConnectionDtoSchema),
  invitationsOutgoing: z.array(ExclusiveConnectionDtoSchema),
  activeConnections: z.array(ExclusiveConnectionDtoSchema),
  pastConnections: z.array(ExclusiveConnectionDtoSchema),
});
export type ConnectionListResponse = z.infer<typeof ConnectionListResponseSchema>;

export const ConnectionBySessionResponseSchema = z.strictObject({
  connection: ExclusiveConnectionDtoSchema.nullable(),
});
export type ConnectionBySessionResponse = z.infer<typeof ConnectionBySessionResponseSchema>;
