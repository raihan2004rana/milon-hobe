'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CORE_PERSONALITY_DIMENSIONS,
  type AssessmentResultSummaryDto,
  type AuthSummaryResponse,
  type PersonalityInsightResponse,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { PersonalityConsentPanel } from './personality-consent-panel';
import {
  describePersonalityError,
  getDimensionMeta,
  getDimensionQualitativeLabel,
  getInsightBadgeInfo,
  parseAssessmentResult,
  parsePersonalityInsightResponse,
  type PersonalityConsentSnapshot,
} from './personality-utils';

interface AssessmentResultWorkspaceProps {
  attemptId: string;
}

export function AssessmentResultWorkspace({ attemptId }: AssessmentResultWorkspaceProps) {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [consentDenied, setConsentDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const [result, setResult] = useState<AssessmentResultSummaryDto | null>(null);
  const [consents, setConsents] = useState<PersonalityConsentSnapshot>({
    assessmentConsentGranted: false,
    assessmentPolicyVersion: null,
    aiInsightConsentGranted: false,
    aiInsightPolicyVersion: null,
  });
  const [consentRefreshKey, setConsentRefreshKey] = useState(0);

  const [insight, setInsight] = useState<PersonalityInsightResponse | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const insightInFlightRef = useRef(false);

  const loadResult = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConsentDenied(false);
    try {
      const me = await apiRequest<AuthSummaryResponse>('/auth/me');
      setUser(me);
      setAuthRequired(false);

      const raw = await apiRequest<unknown>(
        `/personality/assessment/attempts/${encodeURIComponent(attemptId)}/result`,
      );
      setResult(parseAssessmentResult(raw));
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else if (err instanceof ApiClientError && err.statusCode === 403) {
        setConsentDenied(true);
        setResult(null);
      } else {
        setError(describePersonalityError(err));
      }
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void loadResult();
  }, [loadResult]);

  const handleConsentsChange = useCallback(
    (snapshot: PersonalityConsentSnapshot) => {
      setConsents(snapshot);
      if (!snapshot.aiInsightConsentGranted) {
        // Never keep displaying generated insights once AI consent is withdrawn.
        setInsight(null);
        setInsightError(null);
      }
      if (consentDenied && snapshot.assessmentConsentGranted) {
        void loadResult();
      }
    },
    [consentDenied, loadResult],
  );

  const handleGenerateInsight = useCallback(async () => {
    if (insightInFlightRef.current || !consents.aiInsightConsentGranted || !result) {
      return;
    }
    insightInFlightRef.current = true;
    setInsightLoading(true);
    setInsightError(null);

    try {
      const raw = await apiRequest<unknown>(
        `/personality/assessment/attempts/${encodeURIComponent(attemptId)}/insights`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      setInsight(parsePersonalityInsightResponse(raw));
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else if (err instanceof ApiClientError && err.statusCode === 403) {
        setInsight(null);
        setInsightError(describePersonalityError(err));
        setConsentRefreshKey((k) => k + 1);
      } else {
        setInsightError(describePersonalityError(err));
      }
    } finally {
      insightInFlightRef.current = false;
      setInsightLoading(false);
    }
  }, [attemptId, consents.aiInsightConsentGranted, result]);

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local UI state regardless.
    } finally {
      setUser(null);
      setAuthRequired(true);
      setResult(null);
      setInsight(null);
      setSigningOut(false);
    }
  }, []);

  const orderedDimensions = result
    ? [
        ...CORE_PERSONALITY_DIMENSIONS.filter((k) => k in result.dimensionScores),
        ...Object.keys(result.dimensionScores).filter(
          (k) => !(CORE_PERSONALITY_DIMENSIONS as readonly string[]).includes(k),
        ),
      ]
    : [];

  const insightBadge = insight ? getInsightBadgeInfo(insight.status, insight.source) : null;

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/assessment"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/assessment"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            Back to assessment overview
          </Link>
          <Link
            href="/discover"
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
          >
            Go to Discover
          </Link>
        </div>

        {loading ? (
          <div
            className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center"
            role="status"
          >
            <div className="mx-auto mb-3 h-10 w-10 animate-pulse rounded-full bg-[#F5F2FD]" />
            <p className="text-sm text-text-secondary">Loading your reflection profile...</p>
          </div>
        ) : authRequired ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h1 className="text-xl font-semibold text-text-primary">Sign in required</h1>
            <p className="mt-2 text-sm text-text-secondary">
              Your personality reflection is private to your account.
            </p>
            <Link
              href={`/login?next=${encodeURIComponent(`/assessment/${attemptId}/result`)}`}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
            >
              Sign in
            </Link>
          </section>
        ) : consentDenied ? (
          <div className="flex flex-col gap-4">
            <div
              role="alert"
              className="rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] px-4 py-3 text-sm text-[#8F3764]"
            >
              Active Personality Assessment Data Use consent is required to view your reflection
              result.
            </div>
            <PersonalityConsentPanel
              showAssessmentConsent
              showAiConsent={false}
              onConsentsChange={handleConsentsChange}
            />
          </div>
        ) : error || !result ? (
          <section className="rounded-2xl border border-[#F2C8DC] bg-[#FDF4F8] p-6 text-center">
            <p className="text-sm font-medium text-[#8F3764]">
              {error ?? 'Completed reflection result not found.'}
            </p>
            <Link
              href="/assessment"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary"
            >
              Return to assessment overview
            </Link>
          </section>
        ) : (
          <>
            <section
              aria-label="Your reflection profile"
              className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-7"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center rounded-full border border-[#BCE2CE] bg-[#F1FAF5] px-2.5 py-0.5 text-xs font-medium text-[#1E6B47]">
                    Private to you
                  </span>
                  <h1
                    className="mt-2 text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Your Reflection Profile
                  </h1>
                  <p className="mt-1 text-sm text-text-secondary">
                    Broad interaction patterns summarized from your completed questionnaire. Neither
                    end of a spectrum is better or worse.
                  </p>
                </div>
                <span className="text-xs text-text-secondary">
                  Completed {new Date(result.completedAt).toLocaleDateString('en-US')}
                </span>
              </div>

              <div className="flex flex-col gap-4">
                {orderedDimensions.map((key) => {
                  const score = result.dimensionScores[key] ?? 0;
                  const meta = getDimensionMeta(key);
                  const bandLabel = getDimensionQualitativeLabel(key, score);
                  const clamped = Math.max(0, Math.min(100, score));
                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-border-subtle bg-bg-secondary p-4"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-sm font-semibold text-text-primary">{meta.label}</h2>
                        <span className="text-xs font-medium text-[#5B41B4]">{bandLabel}</span>
                      </div>
                      <p className="mt-1 text-xs text-text-secondary">{meta.description}</p>
                      <div
                        role="meter"
                        aria-label={`${meta.label} reflection indicator`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(clamped)}
                        aria-valuetext={`${bandLabel} (${Math.round(clamped)} out of 100)`}
                        className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-bg-primary"
                      >
                        <div
                          className="h-full rounded-full bg-accent-violet"
                          style={{ width: `${clamped}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-text-secondary">
                        <span>Reflective indicator</span>
                        <span className="tabular-nums">{Math.round(clamped)} / 100</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs leading-relaxed text-text-secondary">
                {result.disclaimer}
              </p>
            </section>

            <section
              aria-label="Optional reflection insights"
              className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-7"
            >
              <div className="flex flex-col gap-1">
                <h2
                  className="text-xl font-semibold text-text-primary"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Optional Written Reflections
                </h2>
                <p className="text-sm text-text-secondary">
                  Request an ephemeral, non-clinical summary explaining what your broad response
                  patterns might suggest. Insights are never saved or cached after consent is
                  withdrawn.
                </p>
              </div>

              <PersonalityConsentPanel
                showAssessmentConsent={false}
                showAiConsent
                compact
                refreshKey={consentRefreshKey}
                onConsentsChange={handleConsentsChange}
              />

              <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-4">
                <button
                  type="button"
                  disabled={insightLoading || !consents.aiInsightConsentGranted}
                  onClick={() => void handleGenerateInsight()}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {insightLoading ? 'Generating reflection...' : 'Generate reflection'}
                </button>
                {!consents.aiInsightConsentGranted ? (
                  <p className="text-xs text-text-secondary">
                    Opt in to optional AI-assisted reflection processing above to request written
                    insights.
                  </p>
                ) : null}
              </div>

              {insightError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] px-4 py-3 text-sm text-[#8F3764]"
                >
                  {insightError}
                </div>
              ) : null}

              {insight && insightBadge ? (
                <div className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-bg-secondary p-4 sm:p-5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${insightBadge.toneClass}`}
                    >
                      {insightBadge.label}
                    </span>
                    <span className="text-xs text-text-secondary">{insightBadge.description}</span>
                  </div>

                  {insight.message ? (
                    <p className="text-xs leading-relaxed text-text-secondary">{insight.message}</p>
                  ) : null}

                  {insight.data ? (
                    <>
                      <p className="text-sm leading-relaxed text-text-primary">
                        {insight.data.summary}
                      </p>

                      <div className="grid gap-3 sm:grid-cols-2">
                        {insight.data.insights.map((item) => (
                          <article
                            key={item.dimensionKey}
                            className="rounded-xl border border-border-subtle bg-bg-primary p-4"
                          >
                            <h3 className="text-sm font-semibold text-text-primary">
                              {item.title}
                            </h3>
                            <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
                              {item.reflection}
                            </p>
                          </article>
                        ))}
                      </div>

                      {insight.data.reflectionPrompts.length > 0 ? (
                        <div className="rounded-xl border border-[#E7E1F8] bg-[#F5F2FD] p-4">
                          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5B41B4]">
                            Questions to reflect on
                          </h3>
                          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#4D36A1]">
                            {insight.data.reflectionPrompts.map((prompt) => (
                              <li key={prompt}>{prompt}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </>
                  ) : null}

                  <p className="text-[11px] leading-relaxed text-text-secondary">
                    {insight.disclaimer}
                  </p>
                </div>
              ) : null}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
