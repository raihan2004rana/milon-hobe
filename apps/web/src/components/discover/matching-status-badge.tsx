'use client';

import type { DiscoverState } from './matching-utils';

interface MatchingStatusBadgeProps {
  state: DiscoverState;
}

const STATUS_META: Record<
  DiscoverState,
  { label: string; className: string; dotColor: string; iconPath: string }
> = {
  IDLE: {
    label: 'Idle',
    className: 'border-border-subtle bg-bg-secondary text-text-secondary',
    dotColor: '#777789',
    iconPath: 'M12 8v4l2.5 2.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  },
  WAITING: {
    label: 'Searching',
    className: 'border-[#DCD4F4] bg-[#F5F2FD] text-[#5B41B4]',
    dotColor: '#8064D8',
    iconPath: 'M12 3v3m0 12v3m9-9h-3M6 12H3m15.36-6.36-2.12 2.12M7.76 16.24l-2.12 2.12',
  },
  MATCH_FOUND: {
    label: 'Match Found',
    className: 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]',
    dotColor: '#F3A9CB',
    iconPath: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z',
  },
  ACCEPTED: {
    label: 'Awaiting Peer',
    className: 'border-[#DCD4F4] bg-[#F5F2FD] text-[#5B41B4]',
    dotColor: '#8064D8',
    iconPath: 'M5 12.5l4.2 4.2L19 7',
  },
  ACTIVE: {
    label: 'Active Connection',
    className: 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]',
    dotColor: '#2B8F5E',
    iconPath: 'M9 12l2 2 4-4m6 2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  },
};

export function MatchingStatusBadge({ state }: MatchingStatusBadgeProps) {
  const meta = STATUS_META[state];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${meta.className}`}
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={meta.iconPath} />
      </svg>
      <span>{meta.label}</span>
    </span>
  );
}
