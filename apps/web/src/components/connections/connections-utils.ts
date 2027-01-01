import {
  ConnectionBySessionResponseSchema,
  ConnectionListResponseSchema,
  ExclusiveConnectionDtoSchema,
  type ConnectionBySessionResponse,
  type ConnectionListResponse,
  type ExclusiveConnectionDto,
  type ExclusiveConnectionStatus,
} from '@milon-hobe/shared';
import { ApiClientError } from '../../lib/api-client';

export interface ConnectionStatusMeta {
  label: string;
  toneClass: string;
}

export function getConnectionStatusMeta(
  status: ExclusiveConnectionStatus,
  role?: 'INITIATOR' | 'RECIPIENT',
): ConnectionStatusMeta {
  switch (status) {
    case 'ACTIVE':
      return {
        label: 'Active',
        toneClass: 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]',
      };
    case 'PENDING':
      return {
        label: role === 'RECIPIENT' ? 'Invitation received' : 'Invitation pending',
        toneClass: 'border-[#DCD4F4] bg-[#F5F2FD] text-[#5B41B4]',
      };
    case 'DECLINED':
      return {
        label: 'Declined',
        toneClass: 'border-border-subtle bg-bg-secondary text-text-secondary',
      };
    case 'CANCELLED':
      return {
        label: 'Cancelled',
        toneClass: 'border-border-subtle bg-bg-secondary text-text-secondary',
      };
    case 'EXPIRED':
      return {
        label: 'Expired',
        toneClass: 'border-border-subtle bg-bg-secondary text-text-secondary',
      };
    case 'SAFETY_ENDED':
      return {
        label: 'Ended',
        toneClass: 'border-border-subtle bg-bg-secondary text-text-secondary',
      };
    default:
      return {
        label: 'Ended',
        toneClass: 'border-border-subtle bg-bg-secondary text-text-secondary',
      };
  }
}

export function formatConnectionDate(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown date';
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function describeConnectionError(error: unknown): string {
  if (error instanceof ApiClientError) {
    switch (error.statusCode) {
      case 401:
        return 'Your session has expired. Please sign in again to continue.';
      case 403:
        return error.message || 'You are not authorized to perform this action.';
      case 404:
        return 'This connection or invitation is no longer available.';
      case 409:
        return error.message || 'This connection state has changed. Please refresh.';
      case 429:
        return 'Too many requests. Please wait a moment and try again.';
      default:
        return error.statusCode >= 500
          ? 'The connections service is temporarily unavailable. Please try again shortly.'
          : error.message;
    }
  }
  return 'Unable to reach the server. Check your connection and try again.';
}

export function parseConnectionDto(raw: unknown): ExclusiveConnectionDto {
  const parsed = ExclusiveConnectionDtoSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected connection format.');
  }
  return parsed.data;
}

export function parseConnectionList(raw: unknown): ConnectionListResponse {
  const parsed = ConnectionListResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected connections list format.');
  }
  return parsed.data;
}

export function parseConnectionBySession(raw: unknown): ConnectionBySessionResponse {
  const parsed = ConnectionBySessionResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Received an unexpected session connection format.');
  }
  return parsed.data;
}
