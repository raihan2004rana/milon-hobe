'use client';

import type { MatchingHistoryItem, MatchingHistoryOutcome } from '@milon-hobe/shared';
import { formatHistoryTimestamp } from './matching-utils';

interface MatchingHistorySectionProps {
  items: MatchingHistoryItem[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
}

const OUTCOME_META: Record<
  MatchingHistoryOutcome,
  { label: string; className: string; iconPath: string }
> = {
  SKIPPED: {
    label: 'Skipped',
    className: 'border-border-subtle bg-bg-secondary text-text-secondary',
    iconPath: 'M5 4l10 8-10 8V4zm14 1v14',
  },
  DISCONNECTED: {
    label: 'Disconnected',
    className: 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]',
    iconPath: 'M18 6L6 18M6 6l12 12',
  },
  EXPIRED: {
    label: 'Expired',
    className: 'border-[#E6DFC5] bg-[#FCF9F0] text-[#7A6222]',
    iconPath: 'M12 8v4l2.5 2.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  },
};

export function MatchingHistorySection({
  items,
  loading,
  loadingMore,
  error,
  hasMore,
  onLoadMore,
  onRetry,
}: MatchingHistorySectionProps) {
  return (
    <section
      id="matching-history"
      aria-labelledby="matching-history-heading"
      className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_12px_rgba(36,35,51,0.03)] sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="matching-history-heading"
            className="text-lg font-semibold tracking-tight text-text-primary"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Matching history
          </h2>
          <p className="mt-0.5 text-sm text-text-secondary">
            Recent completed proposals and connections from your account.
          </p>
        </div>
        {items.length > 0 ? (
          <span className="rounded-full border border-border-subtle bg-bg-secondary px-3 py-1 text-xs font-medium text-text-secondary">
            {items.length} loaded
          </span>
        ) : null}
      </div>

      {loading ? (
        <div className="flex flex-col gap-2.5" role="status" aria-label="Loading matching history">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-xl border border-border-subtle bg-bg-secondary"
            />
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm text-[#8F3764]">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg border border-[#E5B3CB] bg-bg-primary px-3 py-1.5 text-xs font-medium text-[#8F3764] hover:bg-bg-secondary"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-subtle bg-bg-secondary px-6 py-10 text-center">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-bg-primary text-text-secondary"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5M12 7v5l3 2" />
            </svg>
          </div>
          <p className="text-sm font-medium text-text-primary">No matching history yet</p>
          <p className="max-w-sm text-xs text-text-secondary">
            Completed, skipped, and expired matches will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle">
            {items.map((item) => {
              const meta = OUTCOME_META[item.outcome];
              return (
                <li
                  key={item.sessionId}
                  className="flex flex-col gap-3 bg-bg-primary px-4 py-3.5 transition-colors hover:bg-bg-secondary/60 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E7E1F8] bg-[#F5F2FD] text-xs font-semibold text-accent-violet"
                    >
                      {(item.peerDisplayName || '?').trim().charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">
                        {item.peerDisplayName || 'Milon Hobe member'}
                      </p>
                      <p className="truncate text-xs text-text-secondary">
                        {item.peerHandle ? `@${item.peerHandle}` : 'Profile unavailable'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 sm:shrink-0">
                    <span className="text-xs text-text-secondary">
                      {formatHistoryTimestamp(item.endedAt)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.className}`}
                    >
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d={meta.iconPath} />
                      </svg>
                      <span>{meta.label}</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>

          {hasMore ? (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-4 py-2 text-xs font-medium text-text-primary transition-colors hover:bg-bg-primary disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingMore ? 'Loading more...' : 'Load more history'}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
