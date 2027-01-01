'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CORE_PERSONALITY_DIMENSIONS,
  PERSONALITY_DISCLAIMER,
  type AssessmentAttemptsOverviewResponse,
  type AuthSummaryResponse,
  type CurrentQuestionnaireResponse,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { PersonalityConsentPanel } from './personality-consent-panel';
import {
  describePersonalityError,
  getDimensionMeta,
  parseAttemptOverview,
  parseAttemptSummary,
  parseCurrentQuestionnaire,
  type PersonalityConsentSnapshot,
} from './personality-utils';

export function AssessmentIntroWorkspace() {
  const router = useRouter();
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);

  const [questionnaire, setQuestionnaire] = useState<CurrentQuestionnaireResponse | null>(null);
  const [overview, setOverview] = useState<AssessmentAttemptsOverviewResponse>({
    activeAttempt: null,
    latestCompletedAttempt: null,
  });
  const [consentSnapshot, setConsentSnapshot] = useState<PersonalityConsentSnapshot>({
    assessmentConsentGranted: false,
    assessmentPolicyVersion: null,
    aiInsightConsentGranted: false,
    aiInsightPolicyVersion: null,
  });

  const [overviewLoading, setOverviewLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startInFlightRef = useRef(false);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const raw = await apiRequest<unknown>('/personality/assessment/attempts');
      setOverview(parseAttemptOverview(raw));
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setOverview({ activeAttempt: null, latestCompletedAttempt: null });
      } else if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else {
        setError(describePersonalityError(err));
      }
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      setInitialLoading(true);
      try {
        const me = await apiRequest<AuthSummaryResponse>('/auth/me');
        if (cancelled) return;
        setUser(me);
        setAuthRequired(false);

        const qRaw = await apiRequest<unknown>('/personality/questionnaire/current');
        if (cancelled) return;
        setQuestionnaire(parseCurrentQuestionnaire(qRaw));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.statusCode === 401) {
          setAuthRequired(true);
          setUser(null);
        } else {
          setError(describePersonalityError(err));
        }
      } finally {
        if (!cancelled) setInitialLoading(false);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleConsentsChange = useCallback(
    (snapshot: PersonalityConsentSnapshot) => {
      setConsentSnapshot(snapshot);
      if (snapshot.assessmentConsentGranted) {
        void loadOverview();
      } else {
        setOverview({ activeAttempt: null, latestCompletedAttempt: null });
      }
    },
    [loadOverview],
  );

  const handleStartOrResume = useCallback(async () => {
    if (startInFlightRef.current || !consentSnapshot.assessmentConsentGranted) {
      return;
    }
    startInFlightRef.current = true;
    setStarting(true);
    setError(null);

    try {
      const raw = await apiRequest<unknown>('/personality/assessment/attempts', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const attempt = parseAttemptSummary(raw);
      router.push(`/assessment/${encodeURIComponent(attempt.id)}`);
    } catch (err) {
      setError(describePersonalityError(err));
    } finally {
      startInFlightRef.current = false;
      setStarting(false);
    }
  }, [consentSnapshot.assessmentConsentGranted, router]);

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local UI state regardless.
    } finally {
      setUser(null);
      setAuthRequired(true);
      setOverview({ activeAttempt: null, latestCompletedAttempt: null });
      setSigningOut(false);
    }
  }, []);

  const dimensions =
    questionnaire?.dimensions && questionnaire.dimensions.length > 0
      ? questionnaire.dimensions
      : CORE_PERSONALITY_DIMENSIONS.map((key, idx) => {
          const meta = getDimensionMeta(key);
          return {
            key,
            displayName: meta.label,
            description: meta.description,
            sortOrder: idx,
          };
        });

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/assessment"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <section className="flex flex-col gap-2">
          <span className="inline-flex w-fit items-center rounded-full border border-[#DCD4F4] bg-[#F5F2FD] px-3 py-1 text-xs font-medium text-[#5B41B4]">
            Optional · Private by default · Non-clinical
          </span>
          <h1
            className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Personality Reflection
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-base">
            Reflect on how you prefer to communicate, recharge, explore ideas, plan, and collaborate
            with others. There are no right or wrong answers — this is a thoughtful starting point
            for meaningful conversations, not a clinical test.
          </p>
        </section>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] px-4 py-3 text-sm text-[#8F3764]"
          >
            {error}
          </div>
        ) : null}

        {initialLoading ? (
          <div
            className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center"
            role="status"
          >
            <div className="mx-auto mb-3 h-10 w-10 animate-pulse rounded-full bg-[#F5F2FD]" />
            <p className="text-sm text-text-secondary">Loading assessment details...</p>
          </div>
        ) : authRequired ? (
          <section className="flex flex-col items-center gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center shadow-[0_2px_16px_rgba(36,35,51,0.04)]">
            <h2
              className="text-xl font-semibold text-text-primary"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Sign in to take the assessment
            </h2>
            <p className="max-w-md text-sm text-text-secondary">
              Your responses and reflection profile are strictly private to your authenticated 18+
              account.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-1">
              <Link
                href="/login?next=/assessment"
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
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
          </section>
        ) : (
          <>
            <section
              aria-label="Assessment action summary"
              className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-7"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2
                    className="text-lg font-semibold text-text-primary sm:text-xl"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {questionnaire?.questionnaire.title ?? 'Milon Discovery Core Reflection'}
                  </h2>
                  <p className="mt-1 max-w-xl text-sm text-text-secondary">
                    {questionnaire?.questionnaire.description ??
                      'Answer honestly at your own pace. You can pause, resume later, and review your answers before completing.'}
                  </p>
                </div>
                {questionnaire ? (
                  <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border-subtle bg-bg-secondary px-3 py-1 text-xs font-medium text-text-secondary">
                    Version {questionnaire.questionnaire.version} · {questionnaire.questions.length}{' '}
                    questions
                  </span>
                ) : null}
              </div>

              <div className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-xs leading-relaxed text-text-secondary">
                {questionnaire?.questionnaire.disclaimer ?? PERSONALITY_DISCLAIMER}
              </div>

              {overview.activeAttempt ? (
                <div className="flex flex-col gap-3 rounded-xl border border-[#DCD4F4] bg-[#F5F2FD] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[#4D36A1]">
                      In-progress assessment found
                    </p>
                    <p className="mt-0.5 text-xs text-[#5B41B4]">
                      {overview.activeAttempt.progress.answeredRequiredCount} of{' '}
                      {overview.activeAttempt.progress.requiredCount} required questions answered (
                      {overview.activeAttempt.progress.completionPercent}% complete).
                    </p>
                  </div>
                  <Link
                    href={`/assessment/${encodeURIComponent(overview.activeAttempt.id)}`}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
                  >
                    Resume assessment
                  </Link>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                {!overview.activeAttempt ? (
                  <button
                    type="button"
                    disabled={
                      starting || overviewLoading || !consentSnapshot.assessmentConsentGranted
                    }
                    onClick={() => void handleStartOrResume()}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {starting
                      ? 'Preparing...'
                      : overview.latestCompletedAttempt
                        ? 'Start new assessment'
                        : 'Start assessment'}
                  </button>
                ) : null}

                {overview.latestCompletedAttempt ? (
                  <Link
                    href={`/assessment/${encodeURIComponent(overview.latestCompletedAttempt.id)}/result`}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-5 py-2.5 text-sm font-medium text-text-primary hover:bg-bg-secondary"
                  >
                    View latest result
                  </Link>
                ) : null}

                {!consentSnapshot.assessmentConsentGranted ? (
                  <p className="text-xs text-text-secondary">
                    Grant Personality Assessment Data Use consent below to begin or view attempts.
                  </p>
                ) : null}
              </div>
            </section>

            <section aria-label="Five reflection dimensions" className="flex flex-col gap-3">
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                What this reflection covers
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {dimensions.map((dim) => (
                  <div
                    key={dim.key}
                    className="rounded-xl border border-border-subtle bg-bg-primary p-4 shadow-[0_1px_8px_rgba(36,35,51,0.03)]"
                  >
                    <h3 className="text-sm font-semibold text-text-primary">{dim.displayName}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
                      {dim.description}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <PersonalityConsentPanel
              showAssessmentConsent
              showAiConsent
              onConsentsChange={handleConsentsChange}
            />
          </>
        )}
      </main>
    </div>
  );
}
