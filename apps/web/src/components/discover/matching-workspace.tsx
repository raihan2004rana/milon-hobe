'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthSummaryResponse,
  MatchingActionResponse,
  MatchingHistoryItem,
  MatchingStatusResponse,
} from '@milon-hobe/shared';
import { MatchingInsightPanel } from '@/components/assessment/matching-insight-panel';
import { ExclusiveConnectionPanel } from '@/components/connections/exclusive-connection-panel';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { DiscoverHeader } from './discover-header';
import { MatchingHistorySection } from './matching-history-section';
import { MatchingStatusBadge } from './matching-status-badge';
import {
  describeApiError,
  formatRemainingSeconds,
  getPollIntervalMs,
  isLatestRequestSequence,
  parseCancelQueueResponse,
  parseJoinQueueResponse,
  parseMatchingHistory,
  parseMatchingStatus,
  shouldClearFeedbackOnTransition,
  shouldPollMatchingStatus,
  type WorkspaceFeedback,
} from './matching-utils';
import { PeerProfileCard } from './peer-profile-card';

type MutationAction = 'join' | 'cancel' | 'accept' | 'skip' | 'disconnect' | null;

const HISTORY_PAGE_SIZE = 10;

export function MatchingWorkspace() {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);

  const [status, setStatus] = useState<MatchingStatusResponse>({ state: 'IDLE' });
  const [statusError, setStatusError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<WorkspaceFeedback | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activeMutation, setActiveMutation] = useState<MutationAction>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [historyItems, setHistoryItems] = useState<MatchingHistoryItem[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isTabVisible, setIsTabVisible] = useState(true);

  const statusSeqRef = useRef(0);
  const statusInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    setIsTabVisible(document.visibilityState === 'visible');
    function handleVisibility() {
      setIsTabVisible(document.visibilityState === 'visible');
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Lightweight 1-second tick only while showing an active countdown.
  useEffect(() => {
    if (
      status.state !== 'WAITING' &&
      status.state !== 'MATCH_FOUND' &&
      status.state !== 'ACCEPTED'
    ) {
      return;
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [status.state]);

  const fetchStatus = useCallback(async (manual = false) => {
    if (statusInFlightRef.current && !manual) {
      return;
    }
    statusInFlightRef.current = true;
    const seq = ++statusSeqRef.current;
    if (manual) {
      setRefreshing(true);
    }

    try {
      const raw = await apiRequest<unknown>('/matching/status');
      const parsed = parseMatchingStatus(raw);
      if (!mountedRef.current || !isLatestRequestSequence(seq, statusSeqRef.current)) {
        return;
      }
      setStatus(parsed);
      setStatusError(null);
      setFeedback((prev) => (shouldClearFeedbackOnTransition(parsed.state, prev) ? null : prev));
      if (parsed.state !== 'WAITING') {
        setConfirmCancelOpen(false);
      }
      if (parsed.state !== 'ACTIVE') {
        setConfirmDisconnectOpen(false);
      }
    } catch (error) {
      if (!mountedRef.current || !isLatestRequestSequence(seq, statusSeqRef.current)) {
        return;
      }
      if (error instanceof ApiClientError && error.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
        return;
      }
      setStatusError(describeApiError(error));
    } finally {
      if (isLatestRequestSequence(seq, statusSeqRef.current)) {
        statusInFlightRef.current = false;
      }
      if (mountedRef.current && manual) {
        setRefreshing(false);
      }
    }
  }, []);

  const fetchHistory = useCallback(async (cursor?: string | null) => {
    const isLoadMore = Boolean(cursor);
    if (isLoadMore) {
      setHistoryLoadingMore(true);
    } else {
      setHistoryLoading(true);
    }
    setHistoryError(null);

    try {
      const query = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
      if (cursor) {
        query.set('cursor', cursor);
      }
      const raw = await apiRequest<unknown>(`/matching/history?${query.toString()}`);
      const parsed = parseMatchingHistory(raw);
      if (!mountedRef.current) {
        return;
      }
      setHistoryItems((prev) => (isLoadMore ? [...prev, ...parsed.items] : parsed.items));
      setHistoryCursor(parsed.nextCursor);
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      if (error instanceof ApiClientError && error.statusCode === 401) {
        setAuthRequired(true);
        return;
      }
      setHistoryError(describeApiError(error));
    } finally {
      if (mountedRef.current) {
        setHistoryLoading(false);
        setHistoryLoadingMore(false);
      }
    }
  }, []);

  // Initial authenticated bootstrap
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      setInitialLoading(true);
      try {
        const me = await apiRequest<AuthSummaryResponse>('/auth/me');
        if (cancelled) {
          return;
        }
        setUser(me);
        setAuthRequired(false);
        await Promise.all([fetchStatus(false), fetchHistory(null)]);
      } catch (error) {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiClientError && error.statusCode === 401) {
          setAuthRequired(true);
          setUser(null);
        } else {
          setStatusError(describeApiError(error));
        }
      } finally {
        if (!cancelled) {
          setInitialLoading(false);
        }
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [fetchHistory, fetchStatus]);

  // Adaptive non-overlapping polling paused when IDLE or tab hidden
  useEffect(() => {
    if (authRequired || initialLoading || !shouldPollMatchingStatus(status.state, isTabVisible)) {
      return;
    }
    const intervalMs = getPollIntervalMs(status.state);
    if (intervalMs <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchStatus(false);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [authRequired, fetchStatus, initialLoading, isTabVisible, status.state]);

  const handleJoinQueue = useCallback(async () => {
    if (status.state !== 'IDLE' || activeMutation !== null) {
      return;
    }
    // Invalidate any older in-flight poll so stale responses cannot overwrite this action.
    statusSeqRef.current += 1;
    setActiveMutation('join');
    setFeedback(null);

    try {
      const raw = await apiRequest<unknown>('/matching/queue', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const joined = parseJoinQueueResponse(raw);
      if (!mountedRef.current) {
        return;
      }
      setStatus({
        state: joined.status,
        sessionId: joined.sessionId,
        expiresAt: joined.expiresAt,
        selfAccepted: false,
        peerAccepted: false,
      });
      setFeedback({
        kind: 'success',
        message: 'You are now in the matching queue. Searching for a compatible match.',
        forState: joined.status,
      });
      await fetchStatus(false);
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      if (error instanceof ApiClientError && error.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
        return;
      }
      setFeedback({ kind: 'error', message: describeApiError(error) });
      await fetchStatus(false);
    } finally {
      if (mountedRef.current) {
        setActiveMutation(null);
      }
    }
  }, [activeMutation, fetchStatus, status.state]);

  const handleCancelQueue = useCallback(async () => {
    if (status.state !== 'WAITING' || activeMutation !== null) {
      return;
    }
    statusSeqRef.current += 1;
    setActiveMutation('cancel');
    setFeedback(null);

    try {
      const raw = await apiRequest<unknown>('/matching/queue', {
        method: 'DELETE',
      });
      const result = parseCancelQueueResponse(raw);
      if (!mountedRef.current) {
        return;
      }
      setConfirmCancelOpen(false);
      setFeedback({
        kind: 'success',
        message: result.cancelled
          ? 'Matching cancelled. You are no longer in the queue.'
          : 'Your queue state has changed. Status has been refreshed.',
        forState: 'IDLE',
      });
      await fetchStatus(false);
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      if (error instanceof ApiClientError && error.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
        return;
      }
      setFeedback({ kind: 'error', message: describeApiError(error) });
      await fetchStatus(false);
    } finally {
      if (mountedRef.current) {
        setActiveMutation(null);
      }
    }
  }, [activeMutation, fetchStatus, status.state]);

  const handleLifecycleAction = useCallback(
    async (action: 'accept' | 'skip' | 'disconnect') => {
      if (status.state === 'IDLE' || activeMutation !== null) {
        return;
      }
      statusSeqRef.current += 1;
      setActiveMutation(action);
      setFeedback(null);

      try {
        const result = await apiRequest<MatchingActionResponse>(`/matching/${action}`, {
          method: 'POST',
          body: JSON.stringify({ sessionId: status.sessionId }),
        });

        if (!mountedRef.current) {
          return;
        }

        if (action === 'accept') {
          setFeedback({
            kind: 'success',
            message:
              result.status === 'ACTIVE'
                ? 'Both of you accepted. Your connection is now active.'
                : 'You accepted this match. Waiting for the other person to accept.',
            forState: result.status === 'ACTIVE' ? 'ACTIVE' : 'ACCEPTED',
          });
        } else if (action === 'skip') {
          setFeedback({
            kind: 'success',
            message: 'Match skipped. Both slots have been released.',
            forState: 'IDLE',
          });
          await fetchHistory(null);
        } else {
          setConfirmDisconnectOpen(false);
          setFeedback({
            kind: 'success',
            message: 'Disconnected from this session.',
            forState: 'IDLE',
          });
          await fetchHistory(null);
        }

        await fetchStatus(false);
      } catch (error) {
        if (!mountedRef.current) {
          return;
        }
        if (error instanceof ApiClientError && error.statusCode === 401) {
          setAuthRequired(true);
          setUser(null);
          return;
        }
        setFeedback({ kind: 'error', message: describeApiError(error) });
        await fetchStatus(false);
      } finally {
        if (mountedRef.current) {
          setActiveMutation(null);
        }
      }
    },
    [activeMutation, fetchHistory, fetchStatus, status],
  );

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local UI state regardless so user isn't stuck.
    } finally {
      if (mountedRef.current) {
        statusSeqRef.current += 1;
        setUser(null);
        setAuthRequired(true);
        setStatus({ state: 'IDLE' });
        setStatusError(null);
        setFeedback(null);
        setConfirmCancelOpen(false);
        setConfirmDisconnectOpen(false);
        setHistoryItems([]);
        setHistoryCursor(null);
        setHistoryError(null);
        setSigningOut(false);
      }
    }
  }, []);

  const countdown =
    status.state === 'WAITING' || status.state === 'MATCH_FOUND' || status.state === 'ACCEPTED'
      ? formatRemainingSeconds(status.expiresAt, nowMs)
      : null;

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader user={user} signingOut={signingOut} onSignOut={() => void handleSignOut()} />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2.5">
              <MatchingStatusBadge state={status.state} />
              {countdown ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-bg-primary px-2.5 py-1 text-xs font-medium tabular-nums text-text-secondary">
                  <span className="sr-only">Time remaining</span>
                  {countdown} left
                </span>
              ) : null}
            </div>
            <h1
              className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Discover
            </h1>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-text-secondary">
              Review your live random matching session, respond to proposals, and manage active
              connections with privacy first.
            </p>
          </div>

          {!authRequired && !initialLoading ? (
            <button
              type="button"
              onClick={() => void fetchStatus(true)}
              disabled={refreshing || activeMutation !== null}
              className="inline-flex min-h-[44px] w-fit items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-2 text-xs font-medium text-text-primary transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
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
                className={refreshing ? 'animate-spin' : ''}
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
              <span>{refreshing ? 'Refreshing...' : 'Refresh status'}</span>
            </button>
          ) : null}
        </section>

        {feedback ? (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`rounded-xl border px-4 py-3 text-sm ${
              feedback.kind === 'error'
                ? 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]'
                : 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {statusError && !authRequired ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-[#8F3764]">{statusError}</p>
            <button
              type="button"
              onClick={() => void fetchStatus(true)}
              className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg border border-[#E5B3CB] bg-bg-primary px-3 py-1.5 text-xs font-medium text-[#8F3764] hover:bg-bg-secondary"
            >
              Retry
            </button>
          </div>
        ) : null}

        <section
          aria-label="Matching workspace"
          className="rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-8"
        >
          {initialLoading ? (
            <div className="flex flex-col items-center gap-4 py-12" role="status">
              <div className="h-12 w-12 animate-pulse rounded-full bg-[#F5F2FD]" />
              <p className="text-sm text-text-secondary">Loading your matching status...</p>
            </div>
          ) : authRequired ? (
            <div className="flex flex-col items-center gap-4 py-10 text-center">
              <div
                aria-hidden="true"
                className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E7E1F8] bg-[#F5F2FD] text-accent-violet"
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              </div>
              <div>
                <h2
                  className="text-xl font-semibold text-text-primary"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Sign in to access Discover
                </h2>
                <p className="mt-1.5 max-w-md text-sm text-text-secondary">
                  Random matching sessions and peer cards are available only to authenticated 18+
                  members.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-5 py-2.5 text-sm font-medium text-text-primary hover:bg-bg-primary"
                >
                  Create account
                </Link>
              </div>
            </div>
          ) : (
            <motion.div
              key={status.state}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              {status.state === 'IDLE' ? (
                <div className="flex flex-col items-center gap-5 py-8 text-center sm:py-10">
                  <div
                    aria-hidden="true"
                    className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E7E1F8] bg-[#F5F2FD] text-accent-violet"
                  >
                    <svg
                      width="28"
                      height="28"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12Z" />
                    </svg>
                  </div>
                  <div className="max-w-lg">
                    <h2
                      className="text-xl font-semibold text-text-primary"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      No active matching session
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                      Start random matching whenever you are ready. Random matching requires an
                      active verified 18+ account, completed onboarding, required consents, and
                      random matching enabled in Preferences.
                    </p>
                  </div>

                  <div className="flex flex-wrap justify-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={activeMutation !== null}
                      onClick={() => void handleJoinQueue()}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {activeMutation === 'join' ? 'Starting...' : 'Start matching'}
                    </button>
                    <Link
                      href="/settings/preferences"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2.5 text-sm font-medium text-text-primary hover:bg-bg-secondary"
                    >
                      Manage preferences
                    </Link>
                    <Link
                      href="/settings/privacy"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2.5 text-sm font-medium text-text-primary hover:bg-bg-secondary"
                    >
                      Privacy settings
                    </Link>
                  </div>
                </div>
              ) : null}

              {status.state === 'WAITING' ? (
                <div className="flex flex-col items-center gap-5 py-10 text-center">
                  <div className="relative flex h-16 w-16 items-center justify-center">
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 animate-ping rounded-full bg-accent-violet/15"
                    />
                    <span
                      aria-hidden="true"
                      className="relative flex h-16 w-16 items-center justify-center rounded-full border border-[#DCD4F4] bg-[#F5F2FD] text-accent-violet"
                    >
                      <svg
                        width="24"
                        height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="9" cy="12" r="4.5" />
                        <circle cx="15" cy="12" r="4.5" stroke="#F3A9CB" />
                      </svg>
                    </span>
                  </div>
                  <div className="max-w-md">
                    <h2
                      className="text-xl font-semibold text-text-primary"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Waiting for a compatible match
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                      Your session is active in the matching queue. This view updates automatically
                      while you keep this tab open.
                    </p>
                  </div>
                  {countdown ? (
                    <p className="rounded-full border border-border-subtle bg-bg-secondary px-4 py-1.5 text-xs font-medium tabular-nums text-text-primary">
                      Queue window remaining: {countdown}
                    </p>
                  ) : null}

                  {confirmCancelOpen ? (
                    <div
                      role="alertdialog"
                      aria-labelledby="cancel-queue-title"
                      aria-describedby="cancel-queue-desc"
                      className="flex w-full max-w-md flex-col gap-3 rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] p-4 text-left sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p id="cancel-queue-title" className="text-sm font-semibold text-[#8F3764]">
                          Leave the matching queue?
                        </p>
                        <p id="cancel-queue-desc" className="mt-0.5 text-xs text-[#8F3764]/90">
                          You will stop searching until you start matching again.
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          disabled={activeMutation !== null}
                          onClick={() => setConfirmCancelOpen(false)}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-xs font-medium text-text-primary hover:bg-bg-secondary"
                        >
                          Keep waiting
                        </button>
                        <button
                          type="button"
                          disabled={activeMutation !== null}
                          onClick={() => void handleCancelQueue()}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3 py-2 text-xs font-medium text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {activeMutation === 'cancel' ? 'Cancelling...' : 'Confirm cancel'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={activeMutation !== null}
                      onClick={() => setConfirmCancelOpen(true)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-5 py-2.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Cancel matching
                    </button>
                  )}
                </div>
              ) : null}

              {status.state === 'MATCH_FOUND' ? (
                <div className="flex flex-col gap-5">
                  <div className="flex flex-col gap-1 border-b border-border-subtle pb-4">
                    <h2
                      className="text-xl font-semibold text-text-primary"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      You have a match proposal
                    </h2>
                    <p className="text-sm text-text-secondary">
                      Review the profile card below. A connection becomes active only after both of
                      you accept.
                    </p>
                  </div>

                  {status.peer ? (
                    <PeerProfileCard peer={status.peer} subtitle="Proposed connection" />
                  ) : (
                    <p className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-secondary">
                      Peer profile details are temporarily unavailable.
                    </p>
                  )}

                  <MatchingInsightPanel sessionId={status.sessionId} sessionState={status.state} />

                  <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-text-secondary">
                      {countdown
                        ? `Respond within ${countdown} before this proposal expires.`
                        : 'Mutual acceptance required to continue.'}
                    </p>
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <button
                        type="button"
                        disabled={activeMutation !== null}
                        onClick={() => void handleLifecycleAction('skip')}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-5 py-2.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {activeMutation === 'skip' ? 'Skipping...' : 'Skip'}
                      </button>
                      <button
                        type="button"
                        disabled={activeMutation !== null}
                        onClick={() => void handleLifecycleAction('accept')}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-6 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {activeMutation === 'accept' ? 'Accepting...' : 'Accept match'}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {status.state === 'ACCEPTED' ? (
                <div className="flex flex-col gap-5">
                  <div className="rounded-xl border border-[#DCD4F4] bg-[#F5F2FD] px-4 py-3.5">
                    <p className="text-sm font-medium text-[#4D36A1]">
                      {status.selfAccepted
                        ? 'You accepted this match — waiting for the other participant.'
                        : 'The other participant accepted — respond below to connect.'}
                    </p>
                    {countdown ? (
                      <p className="mt-1 text-xs tabular-nums text-[#5B41B4]">
                        Time remaining: {countdown}
                      </p>
                    ) : null}
                  </div>

                  {status.peer ? <PeerProfileCard peer={status.peer} /> : null}

                  <MatchingInsightPanel sessionId={status.sessionId} sessionState={status.state} />

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:justify-end">
                    <button
                      type="button"
                      disabled={activeMutation !== null}
                      onClick={() => void handleLifecycleAction('skip')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-5 py-2.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {activeMutation === 'skip' ? 'Skipping...' : 'Skip'}
                    </button>
                    {!status.selfAccepted ? (
                      <button
                        type="button"
                        disabled={activeMutation !== null}
                        onClick={() => void handleLifecycleAction('accept')}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-6 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {activeMutation === 'accept' ? 'Accepting...' : 'Accept match'}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {status.state === 'ACTIVE' ? (
                <div className="flex flex-col gap-5">
                  <div className="flex flex-col gap-1 rounded-xl border border-[#BCE2CE] bg-[#F1FAF5] px-4 py-3.5">
                    <p className="text-sm font-semibold text-[#1E6B47]">Connection established</p>
                    <p className="text-xs text-[#2B6E4E]">
                      Both of you accepted this match. Real-time chat is planned for a future phase;
                      you may disconnect at any time.
                    </p>
                  </div>

                  {status.peer ? (
                    <PeerProfileCard peer={status.peer} subtitle="Active mutual connection" />
                  ) : null}

                  <ExclusiveConnectionPanel sessionId={status.sessionId} />

                  <MatchingInsightPanel sessionId={status.sessionId} sessionState={status.state} />

                  {confirmDisconnectOpen ? (
                    <div
                      role="alertdialog"
                      aria-labelledby="disconnect-confirm-title"
                      aria-describedby="disconnect-confirm-desc"
                      className="flex flex-col gap-3 rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p
                          id="disconnect-confirm-title"
                          className="text-sm font-semibold text-[#8F3764]"
                        >
                          Disconnect this connection?
                        </p>
                        <p
                          id="disconnect-confirm-desc"
                          className="mt-0.5 text-xs text-[#8F3764]/90"
                        >
                          Both active matching slots will be released and this match will be logged
                          to your history.
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          disabled={activeMutation !== null}
                          onClick={() => setConfirmDisconnectOpen(false)}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-2 text-xs font-medium text-text-primary hover:bg-bg-secondary"
                        >
                          Keep connection
                        </button>
                        <button
                          type="button"
                          disabled={activeMutation !== null}
                          onClick={() => void handleLifecycleAction('disconnect')}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3.5 py-2 text-xs font-medium text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {activeMutation === 'disconnect'
                            ? 'Disconnecting...'
                            : 'Confirm disconnect'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={activeMutation !== null}
                        onClick={() => setConfirmDisconnectOpen(true)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-bg-primary px-5 py-2.5 text-sm font-medium text-[#8F3764] transition-colors hover:bg-[#FDF4F8] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Disconnect
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </motion.div>
          )}
        </section>

        {!authRequired && !initialLoading ? (
          <MatchingHistorySection
            items={historyItems}
            loading={historyLoading}
            loadingMore={historyLoadingMore}
            error={historyError}
            hasMore={historyCursor !== null}
            onLoadMore={() => {
              if (historyCursor && !historyLoadingMore) {
                void fetchHistory(historyCursor);
              }
            }}
            onRetry={() => void fetchHistory(null)}
          />
        ) : null}
      </main>
    </div>
  );
}
