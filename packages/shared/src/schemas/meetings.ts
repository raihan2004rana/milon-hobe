import { z } from 'zod';
import {
  EMERGENCY_CONTACT_METHODS,
  MEETING_CONFIG,
  MEETING_STATUSES,
  MEETING_TYPES,
  SAFETY_CHECK_IN_TYPES,
} from '../constants/meetings';

export const MeetingIdParamSchema = z.strictObject({
  id: z.string().uuid('Invalid identifier'),
});
export type MeetingIdParam = z.infer<typeof MeetingIdParamSchema>;

export const CreateMeetingRequestSchema = z.strictObject({
  exclusiveConnectionId: z.string().uuid('Invalid exclusive connection ID'),
  meetingType: z.enum(MEETING_TYPES),
  note: z.string().trim().max(MEETING_CONFIG.maxNoteLength).optional(),
});
export type CreateMeetingRequest = z.infer<typeof CreateMeetingRequestSchema>;

export const MeetingEmptyActionSchema = z.strictObject({});
export type MeetingEmptyAction = z.infer<typeof MeetingEmptyActionSchema>;

export const ScheduleMeetingRequestSchema = z.strictObject({
  proposedTime: z.string().datetime('Must be a valid ISO-8601 UTC timestamp'),
  proposedVenueLabel: z.string().trim().min(3).max(MEETING_CONFIG.maxVenueLabelLength),
  meetingType: z.enum(MEETING_TYPES).optional(),
});
export type ScheduleMeetingRequest = z.infer<typeof ScheduleMeetingRequestSchema>;

export const MeetingPreferencesDtoSchema = z.strictObject({
  preferredMeetingType: z.enum(MEETING_TYPES).nullable(),
  preferPublicPlace: z.boolean(),
  preferredLanguage: z.string().trim().min(2).max(16),
  accessibilityNotes: z.string().trim().max(MEETING_CONFIG.maxNoteLength).nullable(),
  generalScheduleNote: z.string().trim().max(MEETING_CONFIG.maxNoteLength).nullable(),
});
export type MeetingPreferencesDto = z.infer<typeof MeetingPreferencesDtoSchema>;

export const UpdateMeetingPreferencesRequestSchema = z.strictObject({
  preferredMeetingType: z.enum(MEETING_TYPES).nullable().optional(),
  preferPublicPlace: z.boolean().optional(),
  preferredLanguage: z.string().trim().min(2).max(16).optional(),
  accessibilityNotes: z.string().trim().max(MEETING_CONFIG.maxNoteLength).nullable().optional(),
  generalScheduleNote: z.string().trim().max(MEETING_CONFIG.maxNoteLength).nullable().optional(),
});
export type UpdateMeetingPreferencesRequest = z.infer<typeof UpdateMeetingPreferencesRequestSchema>;

export const MeetingLocationShareRequestSchema = z.strictObject({
  approxLabel: z.string().trim().min(2).max(120),
  durationMinutes: z.number().int().min(15).max(MEETING_CONFIG.maxLocationShareMinutes).default(60),
});
export type MeetingLocationShareRequest = z.infer<typeof MeetingLocationShareRequestSchema>;

export const CreateEmergencyContactRequestSchema = z.strictObject({
  label: z.string().trim().min(2).max(60),
  contactMethod: z.enum(EMERGENCY_CONTACT_METHODS),
  contactValue: z.string().trim().min(5).max(120),
});
export type CreateEmergencyContactRequest = z.infer<typeof CreateEmergencyContactRequestSchema>;

export const UpdateEmergencyContactRequestSchema = z.strictObject({
  label: z.string().trim().min(2).max(60).optional(),
  contactMethod: z.enum(EMERGENCY_CONTACT_METHODS).optional(),
  contactValue: z.string().trim().min(5).max(120).optional(),
});
export type UpdateEmergencyContactRequest = z.infer<typeof UpdateEmergencyContactRequestSchema>;

export const EmergencyContactDtoSchema = z.strictObject({
  id: z.string().uuid(),
  label: z.string(),
  contactMethod: z.enum(EMERGENCY_CONTACT_METHODS),
  maskedValue: z.string(),
  isVerified: z.boolean(),
  createdAt: z.string().datetime(),
});
export type EmergencyContactDto = z.infer<typeof EmergencyContactDtoSchema>;

export const RequestContactNotificationSchema = z.strictObject({
  emergencyContactId: z.string().uuid(),
  confirmManualAuthorization: z.literal(true),
});
export type RequestContactNotificationRequest = z.infer<typeof RequestContactNotificationSchema>;

export const MeetingPeerSummarySchema = z.strictObject({
  handle: z.string(),
  displayName: z.string(),
});

export const MeetingRequestDtoSchema = z.strictObject({
  id: z.string().uuid(),
  exclusiveConnectionId: z.string().uuid(),
  status: z.enum(MEETING_STATUSES),
  role: z.enum(['INITIATOR', 'RECIPIENT']),
  peer: MeetingPeerSummarySchema,
  meetingType: z.enum(MEETING_TYPES),
  note: z.string().nullable(),
  proposedTime: z.string().datetime().nullable(),
  proposedVenueLabel: z.string().nullable(),
  selfConfirmedSchedule: z.boolean(),
  peerConfirmedSchedule: z.boolean(),
  selfCheckedInAt: z.string().datetime().nullable(),
  selfSafeDoneAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  disclaimer: z.string(),
});
export type MeetingRequestDto = z.infer<typeof MeetingRequestDtoSchema>;

export const MeetingCheckInResponseSchema = z.strictObject({
  eventId: z.string().uuid(),
  eventType: z.enum(SAFETY_CHECK_IN_TYPES),
  deliveryStatus: z.enum(['RECORDED_IN_APP', 'NOT_SENT_PROVIDER_DISABLED']),
  message: z.string(),
  recordedAt: z.string().datetime(),
});
export type MeetingCheckInResponse = z.infer<typeof MeetingCheckInResponseSchema>;
