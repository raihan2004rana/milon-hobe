'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CURRENT_POLICY_VERSIONS,
  MEETING_SAFETY_DISCLAIMER,
  type AuthSummaryResponse,
  type ConnectionListResponse,
  type MeetingRequestDto,
  type MeetingType,
  type VerificationOverviewResponse,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describePhase08Error,
  formatMeetingDate,
  formatMeetingLabel,
  getMeetingStatusTone,
  meetingTypeOptions,
} from './meetings-utils';

export function MeetingsWorkspace() {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'unauth' | 'ready'>('loading');
  const [signingOut, setSigningOut] = useState(false);

  const [meetings, setMeetings] = useState<MeetingRequestDto[]>([]);
  const [connections, setConnections] = useState<ConnectionListResponse['activeConnections']>([]);
  const [verificationOverview, setVerificationOverview] =
    useState<VerificationOverviewResponse | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState('');
  const [meetingType, setMeetingType] = useState<MeetingType>('COFFEE_OR_TEA');
  const [note, setNote] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const loadData = useCallback(async () => {
    const [mRows, connList, verif] = await Promise.all([
      apiRequest<MeetingRequestDto[]>('/meetings'),
      apiRequest<ConnectionListResponse>('/connections'),
      apiRequest<VerificationOverviewResponse>('/verification/status'),
    ]);
    setMeetings(mRows);
    setConnections(connList.activeConnections);
    setVerificationOverview(verif);
    if (connList.activeConnections.length > 0) {
      setSelectedConnectionId((prev) => prev || connList.activeConnections[0]!.id);
    }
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

  async function handleCreateRequest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedConnectionId || !consentChecked || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/users/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          consentType: 'MEETING_DATA_PROCESSING',
          policyVersion: CURRENT_POLICY_VERSIONS.MEETING_DATA_PROCESSING,
          granted: true,
        }),
      });
      await apiRequest('/meetings/requests', {
        method: 'POST',
        body: JSON.stringify({
          exclusiveConnectionId: selectedConnectionId,
          meetingType,
          ...(note.trim().length > 0 ? { note: note.trim() } : {}),
        }),
      });
      setNote('');
      setConsentChecked(false);
      await loadData();
      setFeedback({ kind: 'success', message: 'Meeting request sent.' });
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
      setMeetings([]);
      setConnections([]);
      setVerificationOverview(null);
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
        activePath="/meetings"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1
              className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              In-Person Meetings
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Consent-based meeting coordination available exclusively for active Exclusive
              Connections.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/settings/meeting-preferences"
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
            >
              Meeting preferences
            </Link>
            <Link
              href="/settings/emergency-contacts"
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
            >
              Emergency contacts
            </Link>
          </div>
        </div>

        <p className="rounded-xl border border-[#E7E1F8] bg-[#F5F2FD] px-4 py-3 text-xs leading-relaxed text-[#4D36A1]">
          {MEETING_SAFETY_DISCLAIMER}
        </p>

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
          <p className="text-sm text-text-secondary">Loading meetings...</p>
        ) : authState === 'unauth' ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h2 className="text-lg font-semibold text-text-primary">Sign in required</h2>
            <Link
              href="/login?next=/meetings"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : (
          <>
            <section className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-text-primary">Request a meeting</h2>
              {verificationOverview &&
              verificationOverview.adultEligibilityStatus !== 'TRUSTED_VERIFIED' ? (
                <div
                  role="note"
                  className="rounded-xl border border-[#E7E1F8] bg-[#F5F2FD] px-4 py-3 text-xs leading-relaxed text-[#4D36A1]"
                >
                  <p className="font-semibold">
                    Trusted adult (18+) age verification is required for in-person meetings
                  </p>
                  <p className="mt-1">
                    Your current adult eligibility status is{' '}
                    <strong>
                      {formatMeetingLabel(verificationOverview.adultEligibilityStatus)}
                    </strong>
                    . Self-declared birth date and identity verification alone do not enable meeting
                    requests.{' '}
                    {verificationOverview.availability.ageVerificationEnabled
                      ? 'Complete age verification in the Verification Center.'
                      : 'External age verification is currently unconfigured and unavailable, so meeting creation and acceptance are disabled.'}
                  </p>
                  <Link
                    href="/verification"
                    className="mt-2 inline-block font-medium text-accent-violet underline"
                  >
                    Open Verification Center
                  </Link>
                </div>
              ) : null}
              {connections.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  You need an active Exclusive Connection before proposing an in-person meeting.{' '}
                  <Link href="/connections" className="font-medium text-accent-violet underline">
                    View Connections
                  </Link>
                  .
                </p>
              ) : (
                <form onSubmit={handleCreateRequest} className="flex flex-col gap-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="meeting-connection-select"
                        className="text-xs font-medium text-text-primary"
                      >
                        Exclusive Connection
                      </label>
                      <select
                        id="meeting-connection-select"
                        name="exclusiveConnectionId"
                        value={selectedConnectionId}
                        onChange={(e) => setSelectedConnectionId(e.target.value)}
                        className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
                      >
                        {connections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.peer.displayName} (@{c.peer.handle})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="meeting-type-select"
                        className="text-xs font-medium text-text-primary"
                      >
                        Public meeting type
                      </label>
                      <select
                        id="meeting-type-select"
                        name="meetingType"
                        value={meetingType}
                        onChange={(e) => setMeetingType(e.target.value as MeetingType)}
                        className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
                      >
                        {meetingTypeOptions().map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="meeting-request-note"
                      className="text-xs font-medium text-text-primary"
                    >
                      Optional note
                    </label>
                    <textarea
                      id="meeting-request-note"
                      name="note"
                      rows={2}
                      maxLength={400}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Suggest a relaxed public setting (do not share sensitive personal details)."
                      className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
                    />
                  </div>

                  <label
                    htmlFor="meeting-consent-checkbox"
                    className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-xs text-text-secondary"
                  >
                    <input
                      id="meeting-consent-checkbox"
                      name="meetingConsent"
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(e) => setConsentChecked(e.target.checked)}
                      className="h-4 w-4 accent-[#8064D8]"
                    />
                    <span>
                      I consent to processing my meeting request data and understand that meeting in
                      person is strictly voluntary.
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !consentChecked ||
                      !selectedConnectionId ||
                      verificationOverview?.adultEligibilityStatus !== 'TRUSTED_VERIFIED'
                    }
                    className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg bg-accent-violet-dark px-5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? 'Sending...' : 'Send meeting request'}
                  </button>
                </form>
              )}
            </section>

            <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-text-primary">Your meetings</h2>
              {meetings.length === 0 ? (
                <p className="text-sm text-text-secondary">No meeting requests yet.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {meetings.map((m) => (
                    <li
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-text-primary">
                          {m.peer.displayName} (@{m.peer.handle}) ·{' '}
                          {formatMeetingLabel(m.meetingType)}
                        </p>
                        <p className="mt-0.5 text-text-secondary">
                          {m.role === 'INITIATOR' ? 'Sent by you' : 'Incoming request'} ·{' '}
                          {m.proposedTime
                            ? `${formatMeetingDate(m.proposedTime)} at ${m.proposedVenueLabel ?? 'TBD'}`
                            : 'Schedule not proposed yet'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getMeetingStatusTone(m.status)}`}
                        >
                          {formatMeetingLabel(m.status)}
                        </span>
                        <Link
                          href={`/meetings/${encodeURIComponent(m.id)}`}
                          className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
                        >
                          Manage
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
