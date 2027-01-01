'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MatchingInsightResponse } from '@milon-hobe/shared';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describePersonalityError,
  getInsightBadgeInfo,
  isMatchingInsightStateAllowed,
  parseMatchingInsightResponse,
} from './personality-utils';

interface MatchingInsightPanelProps {
  sessionId: string;
  sessionState: string;
}

/**
 * Optional, session-scoped conversation insight panel inside Discover.
 * - Authorized strictly against the current MATCH_FOUND, ACCEPTED, or ACTIVE sessionId.
 * - Never accepts a peer user ID or reveals peer consent / assessment status.
 * - Clears cached UI state immediately whenever sessionId or state changes.
 * - Never triggers automatically on render; requires explicit user action.
 */
export function MatchingInsightPanel({ sessionId, sessionState }: MatchingInsightPanelProps) {
  const [insight, setInsight] = useState<MatchingInsightResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentMissing, setConsentMissing] = useState(false);
  const inFlightRef = useRef(false);
  const activeSessionRef = useRef(sessionId);

  const allowed = isMatchingInsightStateAllowed(sessionState);

  useEffect(() => {
    activeSessionRef.current = sessionId;
    setInsight(null);
    setError(null);
    setConsentMissing(false);
  }, [sessionId, allowed]);

  const handleRequestInsight = useCallback(async () => {
    if (!allowed || inFlightRef.current) {
      return;
    }
    const targetSessionId = sessionId;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    setConsentMissing(false);

    try {
      const raw = await apiRequest<unknown>(
        `/personality/matching/sessions/${encodeURIComponent(targetSessionId)}/insights`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      if (activeSessionRef.current !== targetSessionId) {
        return;
      }
      setInsight(parseMatchingInsightResponse(raw));
    } catch (err) {
      if (activeSessionRef.current !== targetSessionId) {
        return;
      }
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setConsentMissing(true);
        setInsight(null);
      } else {
        setError(describePersonalityError(err));
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [allowed, sessionId]);

  if (!allowed) {
    return null;
  }

  const badge = insight ? getInsightBadgeInfo(insight.status, insight.source) : null;

  return (
    <section
      aria-label="Optional conversation insights"
      className="flex flex-col gap-3.5 rounded-xl border border-border-subtle bg-bg-secondary p-4"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">Conversation reflection notes</h3>
          <p className="mt-0.5 text-xs text-text-secondary">
            Optional shared themes and respectful conversation starters for this match. Never
            predicts relationship success or exposes private profiles.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleRequestInsight()}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-[#DCD4F4] bg-bg-primary px-4 py-2 text-xs font-medium text-[#5B41B4] transition-colors hover:bg-[#F5F2FD] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? 'Loading notes...' : insight ? 'Refresh notes' : 'View conversation notes'}
        </button>
      </div>

      {consentMissing ? (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] p-3 text-xs text-[#4D36A1] sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            To request conversation reflection notes, enable your own Personality Assessment and AI
            Insight Processing consents in Privacy settings.
          </span>
          <Link
            href="/settings/privacy"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-accent-violet-dark px-3 py-1.5 text-xs font-medium text-white hover:opacity-95"
          >
            Open Privacy
          </Link>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-3 py-2 text-xs text-[#8F3764]"
        >
          {error}
        </p>
      ) : null}

      {insight && badge ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-primary p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.toneClass}`}
            >
              {badge.label}
            </span>
            {insight.status !== 'UNAVAILABLE' ? (
              <span className="text-[11px] text-text-secondary">{badge.description}</span>
            ) : null}
          </div>

          {insight.status === 'UNAVAILABLE' ? (
            <p className="text-xs leading-relaxed text-text-secondary">
              {insight.message ?? 'Conversation insights are currently unavailable for this match.'}
            </p>
          ) : (
            <>
              {insight.message ? (
                <p className="text-xs leading-relaxed text-text-secondary">{insight.message}</p>
              ) : null}

              {insight.data ? (
                <>
                  <p className="text-sm leading-relaxed text-text-primary">
                    {insight.data.summary}
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {insight.data.highlights.map((item) => (
                      <article
                        key={item.dimensionKey}
                        className="rounded-lg border border-border-subtle bg-bg-secondary p-3"
                      >
                        <h4 className="text-xs font-semibold text-text-primary">{item.theme}</h4>
                        <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                          {item.observation}
                        </p>
                        <p className="mt-2 text-xs font-medium text-[#5B41B4]">
                          Starter: {item.conversationStarter}
                        </p>
                      </article>
                    ))}
                  </div>
                  {insight.data.discussionPrompts.length > 0 ? (
                    <div className="rounded-lg border border-[#E7E1F8] bg-[#F5F2FD] p-3">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[#5B41B4]">
                        Optional topics to explore
                      </h4>
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#4D36A1]">
                        {insight.data.discussionPrompts.map((prompt) => (
                          <li key={prompt}>{prompt}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          )}

          <p className="text-[11px] leading-relaxed text-text-secondary">{insight.disclaimer}</p>
        </div>
      ) : null}
    </section>
  );
}
