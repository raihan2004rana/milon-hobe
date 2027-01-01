'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CURRENT_POLICY_VERSIONS,
  type AuthSummaryResponse,
  type EmergencyContactDto,
  type MeetingCheckInResponse,
  type MeetingRequestDto,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describePhase08Error,
  formatMeetingDate,
  formatMeetingLabel,
  getMeetingStatusTone,
} from './meetings-utils';

interface MeetingDetailWorkspaceProps {
  meetingId: string;
}

interface LocationShareItem {
  id: string;
  isOwner: boolean;
  approxLabel: string;
  expiresAt: string;
  createdAt: string;
}

export function MeetingDetailWorkspace({ meetingId }: MeetingDetailWorkspaceProps) {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'unauth' | 'ready'>('loading');
  const [signingOut, setSigningOut] = useState(false);

  const [meeting, setMeeting] = useState<MeetingRequestDto | null>(null);
  const [contacts, setContacts] = useState<EmergencyContactDto[]>([]);
  const [locationShares, setLocationShares] = useState<LocationShareItem[]>([]);
  const [features, setFeatures] = useState({
    locationSharingEnabled: false,
    emergencyNotificationsEnabled: false,
  });

  const [proposedTimeLocal, setProposedTimeLocal] = useState('');
  const [proposedVenueLabel, setProposedVenueLabel] = useState('');
  const [selectedContactId, setSelectedContactId] = useState('');
  const [manualAuthChecked, setManualAuthChecked] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const loadData = useCallback(async () => {
    const [m, f, shares, cRows] = await Promise.all([
      apiRequest<MeetingRequestDto>(`/meetings/${encodeURIComponent(meetingId)}`),
      apiRequest<{ locationSharingEnabled: boolean; emergencyNotificationsEnabled: boolean }>(
        '/meetings/features',
      ),
      apiRequest<LocationShareItem[]>(`/meetings/${encodeURIComponent(meetingId)}/location-share`),
      apiRequest<EmergencyContactDto[]>('/emergency-contacts'),
    ]);
    setMeeting(m);
    setFeatures(f);
    setLocationShares(shares);
    setContacts(cRows);
    if (cRows.length > 0) {
      setSelectedContactId((prev) => prev || cRows[0]!.id);
    }
    if (m.proposedVenueLabel) {
      setProposedVenueLabel((prev) => prev || m.proposedVenueLabel || '');
    }
  }, [meetingId]);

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

  async function runAction(path: string, successMessage: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/meetings/${encodeURIComponent(meetingId)}/${path}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadData();
      setFeedback({ kind: 'success', message: successMessage });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleSchedule(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!proposedTimeLocal || !proposedVenueLabel.trim() || busy) return;
    const parsedDate = new Date(proposedTimeLocal);
    if (Number.isNaN(parsedDate.getTime())) {
      setFeedback({ kind: 'error', message: 'Please enter a valid date and time.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/meetings/${encodeURIComponent(meetingId)}/schedule`, {
        method: 'POST',
        body: JSON.stringify({
          proposedTime: parsedDate.toISOString(),
          proposedVenueLabel: proposedVenueLabel.trim(),
        }),
      });
      await loadData();
      setFeedback({
        kind: 'success',
        message: 'Schedule proposal saved. Both participants must confirm before it is scheduled.',
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckIn(kind: 'check-in' | 'safe-completion') {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<MeetingCheckInResponse>(
        `/meetings/${encodeURIComponent(meetingId)}/${kind}`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      await loadData();
      setFeedback({ kind: 'success', message: res.message });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleNotifyContact(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedContactId || !manualAuthChecked || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/users/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          consentType: 'SAFETY_NOTIFICATION_AUTHORIZATION',
          policyVersion: CURRENT_POLICY_VERSIONS.SAFETY_NOTIFICATION_AUTHORIZATION,
          granted: true,
        }),
      });
      const res = await apiRequest<MeetingCheckInResponse>(
        `/meetings/${encodeURIComponent(meetingId)}/notify-contact`,
        {
          method: 'POST',
          body: JSON.stringify({
            emergencyContactId: selectedContactId,
            confirmManualAuthorization: true,
          }),
        },
      );
      setManualAuthChecked(false);
      setFeedback({ kind: 'success', message: res.message });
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
      setMeeting(null);
      setFeedback(null);
      setAuthState('unauth');
      setSigningOut(false);
    }
  }

  const isLive =
    meeting &&
    (meeting.status === 'PENDING' ||
      meeting.status === 'ACCEPTED' ||
      meeting.status === 'SCHEDULED');

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/meetings"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <Link href="/meetings" className="text-xs font-medium text-accent-violet hover:underline">
          ← Back to Meetings
        </Link>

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
          <p className="text-sm text-text-secondary">Loading meeting details...</p>
        ) : authState === 'unauth' ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h1 className="text-lg font-semibold text-text-primary">Sign in required</h1>
            <Link
              href={`/login?next=${encodeURIComponent(`/meetings/${meetingId}`)}`}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : meeting ? (
          <>
            <section className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h1
                    className="text-xl font-semibold text-text-primary sm:text-2xl"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Meeting with {meeting.peer.displayName}
                  </h1>
                  <p className="text-xs text-text-secondary">
                    @{meeting.peer.handle} · {formatMeetingLabel(meeting.meetingType)} ·{' '}
                    {meeting.role === 'INITIATOR' ? 'Initiated by you' : 'Received by you'}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${getMeetingStatusTone(meeting.status)}`}
                >
                  {formatMeetingLabel(meeting.status)}
                </span>
              </div>

              {meeting.note ? (
                <p className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-xs text-text-secondary">
                  Note: {meeting.note}
                </p>
              ) : null}

              <div className="grid gap-3 text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-border-subtle bg-bg-secondary p-3">
                  <p className="text-text-secondary">Proposed time</p>
                  <p className="mt-0.5 font-semibold text-text-primary">
                    {formatMeetingDate(meeting.proposedTime)}
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-bg-secondary p-3">
                  <p className="text-text-secondary">Public venue</p>
                  <p className="mt-0.5 font-semibold text-text-primary">
                    {meeting.proposedVenueLabel ?? 'Not proposed yet'}
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-bg-secondary p-3">
                  <p className="text-text-secondary">Your schedule confirmation</p>
                  <p className="mt-0.5 font-semibold text-text-primary">
                    {meeting.selfConfirmedSchedule ? 'Confirmed' : 'Pending'}
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-bg-secondary p-3">
                  <p className="text-text-secondary">Peer schedule confirmation</p>
                  <p className="mt-0.5 font-semibold text-text-primary">
                    {meeting.peerConfirmedSchedule ? 'Confirmed' : 'Pending'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {meeting.status === 'PENDING' && meeting.role === 'RECIPIENT' ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction('accept', 'Meeting request accepted.')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 text-xs font-medium text-white"
                    >
                      Accept request
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction('decline', 'Meeting request declined.')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-4 text-xs font-medium text-[#8F3764]"
                    >
                      Decline
                    </button>
                  </>
                ) : null}

                {meeting.proposedTime &&
                meeting.proposedVenueLabel &&
                (meeting.status === 'ACCEPTED' || meeting.status === 'SCHEDULED') &&
                !meeting.selfConfirmedSchedule ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction('confirm', 'Schedule confirmation recorded.')}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 text-xs font-medium text-white"
                  >
                    Confirm proposed schedule
                  </button>
                ) : null}

                {meeting.status === 'SCHEDULED' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction('complete', 'Meeting marked completed.')}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#BCE2CE] bg-[#F1FAF5] px-4 text-xs font-medium text-[#1E6B47]"
                  >
                    Mark completed
                  </button>
                ) : null}

                {isLive ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction('cancel', 'Meeting cancelled.')}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-4 text-xs font-medium text-[#8F3764]"
                  >
                    Cancel meeting
                  </button>
                ) : null}
              </div>
            </section>

            {meeting.status === 'ACCEPTED' || meeting.status === 'SCHEDULED' ? (
              <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
                <h2 className="text-lg font-semibold text-text-primary">
                  Propose or update public schedule
                </h2>
                <form onSubmit={handleSchedule} className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="meeting-proposed-time"
                      className="text-xs font-medium text-text-primary"
                    >
                      Date &amp; time
                    </label>
                    <input
                      id="meeting-proposed-time"
                      name="proposedTime"
                      type="datetime-local"
                      required
                      value={proposedTimeLocal}
                      onChange={(e) => setProposedTimeLocal(e.target.value)}
                      className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="meeting-proposed-venue"
                      className="text-xs font-medium text-text-primary"
                    >
                      Public venue label
                    </label>
                    <input
                      id="meeting-proposed-venue"
                      name="proposedVenueLabel"
                      type="text"
                      required
                      minLength={3}
                      maxLength={160}
                      value={proposedVenueLabel}
                      onChange={(e) => setProposedVenueLabel(e.target.value)}
                      placeholder="e.g. City Library Café"
                      className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg bg-accent-violet-dark px-5 text-xs font-medium text-white"
                  >
                    Save proposal
                  </button>
                </form>
              </section>
            ) : null}

            <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-text-primary">
                Safety check-in &amp; optional safeguards
              </h2>
              <p className="text-xs leading-relaxed text-text-secondary">{meeting.disclaimer}</p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCheckIn('check-in')}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] px-4 text-xs font-medium text-[#5B41B4]"
                >
                  Manual check-in
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCheckIn('safe-completion')}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#BCE2CE] bg-[#F1FAF5] px-4 text-xs font-medium text-[#1E6B47]"
                >
                  Mark safe completion
                </button>
              </div>
              <p className="text-xs text-text-secondary">
                Last check-in: {formatMeetingDate(meeting.selfCheckedInAt)} · Safe completion:{' '}
                {formatMeetingDate(meeting.selfSafeDoneAt)}
              </p>

              <div className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-xs">
                <p className="font-semibold text-text-primary">
                  Location sharing ({features.locationSharingEnabled ? 'Enabled' : 'Disabled'})
                </p>
                <p className="mt-1 text-text-secondary">
                  {features.locationSharingEnabled
                    ? 'You can revoke active location shares at any time.'
                    : 'Live location sharing is disabled by platform configuration. No GPS or location data is collected.'}
                </p>
                {locationShares.length > 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction('location-share/revoke', 'Active location shares revoked.')
                    }
                    className="mt-2 inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-3 text-xs font-medium text-[#8F3764]"
                  >
                    Revoke my location share
                  </button>
                ) : null}
              </div>

              <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-secondary p-4 text-xs">
                <p className="font-semibold text-text-primary">
                  Manual trusted-contact notification (
                  {features.emergencyNotificationsEnabled ? 'Configured' : 'Provider unavailable'})
                </p>
                <p className="text-text-secondary">
                  Milon Hobe never contacts emergency contacts or police automatically. Requests
                  logged while no SMS/email delivery provider is configured are recorded honestly as{' '}
                  <strong>NOT_SENT_PROVIDER_DISABLED</strong>.
                </p>
                {contacts.length === 0 ? (
                  <Link
                    href="/settings/emergency-contacts"
                    className="font-medium text-accent-violet underline"
                  >
                    Add a private emergency contact
                  </Link>
                ) : (
                  <form onSubmit={handleNotifyContact} className="flex flex-col gap-2">
                    <select
                      id="meeting-emergency-contact"
                      name="emergencyContactId"
                      aria-label="Choose emergency contact"
                      value={selectedContactId}
                      onChange={(e) => setSelectedContactId(e.target.value)}
                      className="min-h-[40px] max-w-sm rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs"
                    >
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label} ({c.maskedValue})
                        </option>
                      ))}
                    </select>
                    <label
                      htmlFor="meeting-manual-notify-confirm"
                      className="flex min-h-[40px] items-center gap-2"
                    >
                      <input
                        id="meeting-manual-notify-confirm"
                        name="confirmManualAuthorization"
                        type="checkbox"
                        checked={manualAuthChecked}
                        onChange={(e) => setManualAuthChecked(e.target.checked)}
                        className="h-4 w-4 accent-[#8064D8]"
                      />
                      <span>I explicitly authorize logging this manual notification request.</span>
                    </label>
                    <button
                      type="submit"
                      disabled={busy || !manualAuthChecked}
                      className="inline-flex min-h-[40px] w-fit items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary disabled:opacity-50"
                    >
                      Log manual notification request
                    </button>
                  </form>
                )}
              </div>
            </section>
          </>
        ) : (
          <p className="text-sm text-text-secondary">Meeting not found.</p>
        )}
      </main>
    </div>
  );
}
