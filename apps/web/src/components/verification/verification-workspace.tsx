'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  CURRENT_POLICY_VERSIONS,
  type AuthSummaryResponse,
  type VerificationOverviewResponse,
  type VerificationType,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import {
  formatMeetingDate,
  formatMeetingLabel,
  getMeetingStatusTone,
  describePhase08Error,
} from '@/components/meetings/meetings-utils';
import { ApiClientError, apiRequest } from '@/lib/api-client';

const VERIFICATION_OPTIONS: Array<{
  type: VerificationType;
  title: string;
  description: string;
  consentType: 'AGE_VERIFICATION_DATA_PROCESSING' | 'IDENTITY_VERIFICATION_DATA_PROCESSING';
}> = [
  {
    type: 'ADULT_AGE_VERIFICATION',
    title: 'Adult (18+) Age Verification',
    description:
      'Confirms adult eligibility through an external age verification provider once configured.',
    consentType: 'AGE_VERIFICATION_DATA_PROCESSING',
  },
  {
    type: 'IDENTITY_VERIFICATION',
    title: 'Identity Verification',
    description:
      'Improves platform trust using an external provider reference only — Milon Hobe never stores raw IDs.',
    consentType: 'IDENTITY_VERIFICATION_DATA_PROCESSING',
  },
  {
    type: 'OPTIONAL_SELFIE_LIVENESS_VERIFICATION',
    title: 'Optional Liveness Check',
    description:
      'Optional check performed externally by a supported provider. Never stores selfies or biometrics here.',
    consentType: 'IDENTITY_VERIFICATION_DATA_PROCESSING',
  },
];

export function VerificationWorkspace() {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'unauth' | 'ready'>('loading');
  const [signingOut, setSigningOut] = useState(false);
  const [overview, setOverview] = useState<VerificationOverviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const loadData = useCallback(async () => {
    const data = await apiRequest<VerificationOverviewResponse>('/verification/status');
    setOverview(data);
  }, []);

  useEffect(() => {
    async function bootstrap() {
      try {
        const me = await apiRequest<AuthSummaryResponse>('/auth/me');
        setUser(me);
        await loadData();
        setAuthState('ready');
      } catch (err) {
        if (err instanceof ApiClientError && err.statusCode === 401) {
          setAuthState('unauth');
        } else {
          setFeedback({ kind: 'error', message: describePhase08Error(err) });
          setAuthState('ready');
        }
      }
    }
    void bootstrap();
  }, [loadData]);

  async function startVerification(
    type: VerificationType,
    consentType: 'AGE_VERIFICATION_DATA_PROCESSING' | 'IDENTITY_VERIFICATION_DATA_PROCESSING',
  ) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/users/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          consentType,
          policyVersion: CURRENT_POLICY_VERSIONS[consentType],
          granted: true,
        }),
      });
      await apiRequest('/verification/requests', {
        method: 'POST',
        body: JSON.stringify({ verificationType: type }),
      });
      await loadData();
      setFeedback({ kind: 'success', message: 'Verification request started.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  async function cancelRequest(id: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/verification/requests/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadData();
      setFeedback({ kind: 'success', message: 'Verification request cancelled.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local UI state regardless.
    } finally {
      setUser(null);
      setOverview(null);
      setFeedback(null);
      setAuthState('unauth');
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/verification"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-col gap-1.5">
          <h1
            className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Verification Center
          </h1>
          <p className="text-sm text-text-secondary">
            Manage adult eligibility and optional identity verification safely without storing raw
            documents on Milon Hobe.
          </p>
        </div>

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

        {authState === 'loading' ? (
          <p className="text-sm text-text-secondary">Loading verification status...</p>
        ) : authState === 'unauth' ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h2 className="text-lg font-semibold text-text-primary">Sign in required</h2>
            <p className="mt-1 text-sm text-text-secondary">
              Sign in to view your verification status.
            </p>
            <Link
              href="/login?next=/verification"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : overview ? (
          <>
            <section
              aria-label="Provider availability"
              className={`rounded-2xl border p-5 text-sm ${
                overview.availability.providerConfigured
                  ? 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
                  : 'border-[#E7E1F8] bg-[#F5F2FD] text-[#4D36A1]'
              }`}
            >
              <p className="font-semibold">
                {overview.availability.providerConfigured
                  ? 'Verification provider connected'
                  : 'External verification provider currently unavailable'}
              </p>
              <p className="mt-1 text-xs leading-relaxed">{overview.availability.message}</p>
            </section>

            <section
              aria-label="Current verification statuses"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                <p className="text-xs text-text-secondary">Adult (18+) Eligibility</p>
                <p className="mt-1.5 text-sm font-semibold text-text-primary">
                  {formatMeetingLabel(overview.adultEligibilityStatus)}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                <p className="text-xs text-text-secondary">Age Verification</p>
                <span
                  className={`mt-1.5 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getMeetingStatusTone(overview.ageStatus)}`}
                >
                  {formatMeetingLabel(overview.ageStatus)}
                </span>
              </div>
              <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                <p className="text-xs text-text-secondary">Identity Verification</p>
                <span
                  className={`mt-1.5 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getMeetingStatusTone(overview.identityStatus)}`}
                >
                  {formatMeetingLabel(overview.identityStatus)}
                </span>
              </div>
              <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                <p className="text-xs text-text-secondary">Optional Liveness</p>
                <span
                  className={`mt-1.5 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getMeetingStatusTone(overview.livenessStatus)}`}
                >
                  {formatMeetingLabel(overview.livenessStatus)}
                </span>
              </div>
            </section>

            <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-text-primary">Verification options</h2>
              <p className="text-xs leading-relaxed text-text-secondary">
                {overview.privacyNotice}
              </p>

              <div className="mt-1 grid gap-3">
                {VERIFICATION_OPTIONS.map((opt) => {
                  const enabled =
                    opt.type === 'ADULT_AGE_VERIFICATION'
                      ? overview.availability.ageVerificationEnabled
                      : opt.type === 'IDENTITY_VERIFICATION'
                        ? overview.availability.identityVerificationEnabled
                        : overview.availability.livenessVerificationEnabled;
                  return (
                    <div
                      key={opt.type}
                      className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-text-primary">{opt.title}</h3>
                        <p className="mt-0.5 text-xs text-text-secondary">{opt.description}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || !enabled}
                        onClick={() => void startVerification(opt.type, opt.consentType)}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-accent-violet-dark px-4 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {enabled ? 'Start verification' : 'Unavailable'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-text-primary">Verification history</h2>
              {overview.requests.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  No verification requests have been submitted yet.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {overview.requests.map((req) => (
                    <li
                      key={req.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-text-primary">
                          {formatMeetingLabel(req.verificationType)}
                        </p>
                        <p className="mt-0.5 text-text-secondary">
                          Created {formatMeetingDate(req.createdAt)}
                          {req.rejectionReasonCategory
                            ? ` · Reason: ${formatMeetingLabel(req.rejectionReasonCategory)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getMeetingStatusTone(req.status)}`}
                        >
                          {formatMeetingLabel(req.status)}
                        </span>
                        {req.status === 'PENDING' || req.status === 'REQUIRES_RESUBMISSION' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void cancelRequest(req.id)}
                            className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary"
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
