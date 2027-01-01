import type { MeetingStatus, MeetingType, VerificationStatus } from '@milon-hobe/shared';

export function formatMeetingLabel(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

export function formatMeetingDate(iso: string | null | undefined): string {
  if (!iso) return 'Not set';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not set';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getMeetingStatusTone(status: MeetingStatus | VerificationStatus): string {
  switch (status) {
    case 'VERIFIED':
    case 'SCHEDULED':
    case 'COMPLETED':
      return 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]';
    case 'ACCEPTED':
    case 'PENDING':
    case 'IN_REVIEW':
      return 'border-[#DCD4F4] bg-[#F5F2FD] text-[#5B41B4]';
    case 'SAFETY_CANCELLED':
    case 'REJECTED':
    case 'REQUIRES_RESUBMISSION':
      return 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]';
    default:
      return 'border-border-subtle bg-bg-secondary text-text-secondary';
  }
}

export function meetingTypeOptions(): Array<{ value: MeetingType; label: string }> {
  return [
    { value: 'COFFEE_OR_TEA', label: 'Coffee or tea' },
    { value: 'WALK_IN_PUBLIC_PARK', label: 'Walk in a public park' },
    { value: 'MEAL_PUBLIC_VENUE', label: 'Meal at a public venue' },
    { value: 'MUSEUM_OR_EVENT', label: 'Museum or public event' },
    { value: 'OTHER_PUBLIC_PLACE', label: 'Other public place' },
  ];
}

export function describePhase08Error(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}
