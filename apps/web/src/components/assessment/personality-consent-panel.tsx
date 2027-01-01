'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CURRENT_POLICY_VERSIONS,
  PERSONALITY_AI_PROCESSING_POLICY_SUMMARY,
} from '@milon-hobe/shared';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describePersonalityError,
  extractPersonalityConsents,
  type ConsentLedgerEntry,
  type PersonalityConsentSnapshot,
} from './personality-utils';

type ConsentTarget = 'PERSONALITY_ASSESSMENT_DATA_USE' | 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING';

interface PersonalityConsentPanelProps {
  /** Which independent consent controls to show. */
  showAssessmentConsent?: boolean;
  showAiConsent?: boolean;
  /** Optional parent notification when authoritative consent state refreshes from the backend. */
  onConsentsChange?: (snapshot: PersonalityConsentSnapshot) => void;
  /** Increment to force a fresh GET /users/me/consents check (e.g., after a 403 error). */
  refreshKey?: number;
  compact?: boolean;
}

/**
 * Independent, explicit consent panel for personality assessment data use and
 * optional AI-assisted explanatory insight processing.
 * - Reads real state from GET /api/v1/users/me/consents.
 * - Never auto-grants consent on mount, assessment start, or insight view.
 * - Writes exclusively through POST /api/v1/users/me/consents with explicit policyVersion.
 */
export function PersonalityConsentPanel({
  showAssessmentConsent = true,
  showAiConsent = true,
  onConsentsChange,
  refreshKey = 0,
  compact = false,
}: PersonalityConsentPanelProps) {
  const [consents, setConsents] = useState<PersonalityConsentSnapshot>({
    assessmentConsentGranted: false,
    assessmentPolicyVersion: null,
    aiInsightConsentGranted: false,
    aiInsightPolicyVersion: null,
  });
  const [loading, setLoading] = useState(true);
  const [busyType, setBusyType] = useState<ConsentTarget | null>(null);
  const [confirmWithdrawType, setConfirmWithdrawType] = useState<ConsentTarget | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const loadConsents = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await apiRequest<ConsentLedgerEntry[]>('/users/me/consents');
      const snapshot = extractPersonalityConsents(Array.isArray(rows) ? rows : []);
      setConsents(snapshot);
      onConsentsChange?.(snapshot);
      setFeedback((prev) => (prev?.kind === 'error' ? null : prev));
    } catch (error) {
      if (error instanceof ApiClientError && error.statusCode === 401) {
        setFeedback({ kind: 'error', message: 'Please sign in to manage your consent choices.' });
      } else {
        setFeedback({ kind: 'error', message: describePersonalityError(error) });
      }
    } finally {
      setLoading(false);
    }
  }, [onConsentsChange]);

  useEffect(() => {
    void loadConsents();
  }, [loadConsents, refreshKey]);

  async function updateConsent(consentType: ConsentTarget, granted: boolean) {
    if (busyType !== null) {
      return;
    }
    setBusyType(consentType);
    setFeedback(null);

    try {
      const policyVersion = CURRENT_POLICY_VERSIONS[consentType];
      await apiRequest('/users/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          consentType,
          policyVersion,
          granted,
        }),
      });
      setConfirmWithdrawType(null);
      await loadConsents();
      setFeedback({
        kind: 'success',
        message: granted
          ? consentType === 'PERSONALITY_ASSESSMENT_DATA_USE'
            ? 'Personality assessment consent granted.'
            : 'Optional AI insight processing consent granted.'
          : consentType === 'PERSONALITY_ASSESSMENT_DATA_USE'
            ? 'Personality assessment consent withdrawn. Access to assessments and insights is now paused.'
            : 'Optional AI insight processing consent withdrawn immediately.',
      });
    } catch (error) {
      setFeedback({ kind: 'error', message: describePersonalityError(error) });
      await loadConsents();
    } finally {
      setBusyType(null);
    }
  }

  return (
    <section
      aria-label="Personality and AI insight consent settings"
      className={`flex flex-col gap-4 ${
        compact
          ? ''
          : 'rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-6'
      }`}
    >
      <div className="flex flex-col gap-1">
        <h2
          className="text-base font-semibold text-text-primary sm:text-lg"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Personality &amp; AI Insight Consents
        </h2>
        <p className="text-xs leading-relaxed text-text-secondary sm:text-sm">
          Each permission is independent, optional, and revocable at any time. Refusing AI insight
          consent never prevents you from taking or viewing your standard personality reflection.
        </p>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm ${
            feedback.kind === 'error'
              ? 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]'
              : 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
          }`}
        >
          {feedback.message}
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-3" role="status">
          <div className="h-20 animate-pulse rounded-xl bg-bg-secondary" />
          <p className="text-xs text-text-secondary">Loading your current consent status...</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {showAssessmentConsent ? (
            <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Personality Assessment Data Use
                  </h3>
                  <span
                    className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      consents.assessmentConsentGranted
                        ? 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
                        : 'border-border-subtle bg-bg-primary text-text-secondary'
                    }`}
                  >
                    {consents.assessmentConsentGranted ? 'Granted' : 'Not granted'}
                  </span>
                </div>
                <p className="break-words text-xs leading-relaxed text-text-secondary">
                  Allows Milon Hobe to store your assessment responses and calculate a private,
                  non-clinical reflection profile for you. Never shown publicly on your profile.
                </p>
                <p className="text-[11px] font-medium text-text-secondary">
                  Policy version: {CURRENT_POLICY_VERSIONS.PERSONALITY_ASSESSMENT_DATA_USE}
                </p>
              </div>

              {confirmWithdrawType === 'PERSONALITY_ASSESSMENT_DATA_USE' ? (
                <div
                  role="alertdialog"
                  aria-label="Confirm withdrawal of personality assessment consent"
                  className="flex flex-col gap-2.5 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-xs text-[#8F3764]">
                    Withdraw assessment consent? Reading or updating your attempts and generating
                    insights will stop until you opt in again.
                  </p>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() => setConfirmWithdrawType(null)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary"
                    >
                      Keep granted
                    </button>
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() => void updateConsent('PERSONALITY_ASSESSMENT_DATA_USE', false)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3 py-1.5 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
                    >
                      {busyType === 'PERSONALITY_ASSESSMENT_DATA_USE'
                        ? 'Withdrawing...'
                        : 'Confirm withdraw'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {consents.assessmentConsentGranted ? (
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() => setConfirmWithdrawType('PERSONALITY_ASSESSMENT_DATA_USE')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-bg-primary px-4 py-2 text-xs font-medium text-[#8F3764] hover:bg-[#FDF4F8] disabled:opacity-60"
                    >
                      Withdraw consent
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() => void updateConsent('PERSONALITY_ASSESSMENT_DATA_USE', true)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
                    >
                      {busyType === 'PERSONALITY_ASSESSMENT_DATA_USE'
                        ? 'Saving...'
                        : 'Grant assessment consent'}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : null}

          {showAiConsent ? (
            <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-text-primary">
                    Optional AI-Assisted Reflection Processing
                  </h3>
                  <span
                    className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      consents.aiInsightConsentGranted
                        ? 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
                        : 'border-border-subtle bg-bg-primary text-text-secondary'
                    }`}
                  >
                    {consents.aiInsightConsentGranted ? 'Granted' : 'Not granted'}
                  </span>
                </div>
                <p className="break-words text-xs leading-relaxed text-text-secondary">
                  {PERSONALITY_AI_PROCESSING_POLICY_SUMMARY}
                </p>
                <p className="rounded-lg border border-[#E7E1F8] bg-[#F5F2FD] px-2.5 py-1.5 text-[11px] leading-relaxed text-[#4D36A1]">
                  <strong>Current provider status:</strong> External AI inference is currently
                  disabled and unconfigured by default. While disabled, opted-in requests return
                  clearly labeled deterministic template reflections — no external AI model receives
                  your data.
                </p>
                <p className="text-[11px] font-medium text-text-secondary">
                  Policy version: {CURRENT_POLICY_VERSIONS.PERSONALITY_AI_INSIGHT_DATA_PROCESSING}
                </p>
              </div>

              {confirmWithdrawType === 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING' ? (
                <div
                  role="alertdialog"
                  aria-label="Confirm withdrawal of AI insight processing consent"
                  className="flex flex-col gap-2.5 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-xs text-[#8F3764]">
                    Withdraw AI insight processing consent? Future individual and shared matching
                    insight requests will stop immediately.
                  </p>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() => setConfirmWithdrawType(null)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary"
                    >
                      Keep granted
                    </button>
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() =>
                        void updateConsent('PERSONALITY_AI_INSIGHT_DATA_PROCESSING', false)
                      }
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3 py-1.5 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
                    >
                      {busyType === 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING'
                        ? 'Withdrawing...'
                        : 'Confirm withdraw'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {consents.aiInsightConsentGranted ? (
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() =>
                        setConfirmWithdrawType('PERSONALITY_AI_INSIGHT_DATA_PROCESSING')
                      }
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-bg-primary px-4 py-2 text-xs font-medium text-[#8F3764] hover:bg-[#FDF4F8] disabled:opacity-60"
                    >
                      Withdraw AI consent
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyType !== null}
                      onClick={() =>
                        void updateConsent('PERSONALITY_AI_INSIGHT_DATA_PROCESSING', true)
                      }
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
                    >
                      {busyType === 'PERSONALITY_AI_INSIGHT_DATA_PROCESSING'
                        ? 'Saving...'
                        : 'Grant AI insight consent'}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
