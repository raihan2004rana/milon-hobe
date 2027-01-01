export const MEETING_STATUSES = [
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'CANCELLED',
  'SCHEDULED',
  'COMPLETED',
  'EXPIRED',
  'SAFETY_CANCELLED',
] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const MEETING_TYPES = [
  'COFFEE_OR_TEA',
  'WALK_IN_PUBLIC_PARK',
  'MEAL_PUBLIC_VENUE',
  'MUSEUM_OR_EVENT',
  'OTHER_PUBLIC_PLACE',
] as const;
export type MeetingType = (typeof MEETING_TYPES)[number];

export const EMERGENCY_CONTACT_METHODS = ['EMAIL', 'PHONE'] as const;
export type EmergencyContactMethod = (typeof EMERGENCY_CONTACT_METHODS)[number];

export const SAFETY_CHECK_IN_TYPES = [
  'CHECK_IN',
  'SAFE_COMPLETION',
  'CONTACT_NOTIFICATION_REQUESTED',
] as const;
export type SafetyCheckInType = (typeof SAFETY_CHECK_IN_TYPES)[number];

export const MEETING_CONFIG = {
  requestTtlDays: 7,
  maxVenueLabelLength: 160,
  maxNoteLength: 400,
  maxLocationShareMinutes: 240,
  maxEmergencyContacts: 5,
} as const;

export const VALID_MEETING_TRANSITIONS: Readonly<Record<MeetingStatus, readonly MeetingStatus[]>> =
  {
    PENDING: ['ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED', 'SAFETY_CANCELLED'],
    ACCEPTED: ['SCHEDULED', 'CANCELLED', 'EXPIRED', 'SAFETY_CANCELLED'],
    SCHEDULED: ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'SAFETY_CANCELLED'],
    DECLINED: [],
    CANCELLED: [],
    COMPLETED: [],
    EXPIRED: [],
    SAFETY_CANCELLED: [],
  };

export function isValidMeetingTransition(from: MeetingStatus, to: MeetingStatus): boolean {
  return VALID_MEETING_TRANSITIONS[from].includes(to);
}

export const MEETING_SAFETY_DISCLAIMER =
  'In-person meetings are strictly voluntary and require separate mutual consent beyond an Exclusive Connection. Public venues are strongly recommended; Milon Hobe never verifies venue safety, never shares your location automatically, never notifies emergency contacts automatically, and never contacts police or emergency services autonomously.';
