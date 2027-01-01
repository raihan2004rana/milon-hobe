import { ApiClientError } from '../../lib/api-client';

export function formatSafetyLabel(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getSafetyStatusTone(status: string): string {
  switch (status) {
    case 'URGENT':
    case 'HIGH':
    case 'PERMANENT_SUSPENSION':
    case 'TEMPORARY_SUSPENSION':
      return 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]';
    case 'SUBMITTED':
    case 'UNDER_REVIEW':
    case 'NEEDS_MORE_INFORMATION':
    case 'MEDIUM':
      return 'border-[#DCD4F4] bg-[#F5F2FD] text-[#5B41B4]';
    case 'ACTION_TAKEN':
    case 'OVERTURNED':
    case 'UPHELD':
      return 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]';
    default:
      return 'border-border-subtle bg-bg-secondary text-text-secondary';
  }
}

export function formatSafetyDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);
}

export function describeSafetyError(error: unknown): string {
  if (error instanceof ApiClientError) {
    switch (error.statusCode) {
      case 401:
        return 'Your session has expired. Please sign in again to continue.';
      case 403:
        return error.message || 'You do not have permission to access this safety resource.';
      case 404:
        return 'The requested item was not found.';
      case 409:
        return error.message || 'This action conflicts with the current state.';
      case 429:
        return 'Too many requests. Please wait a moment and try again.';
      default:
        return error.statusCode >= 500
          ? 'The safety service is temporarily unavailable. Please try again shortly.'
          : error.message;
    }
  }
  return 'Unable to reach the server. Check your connection and try again.';
}
