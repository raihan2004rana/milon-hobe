'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  MODERATION_ACTION_TYPES,
  SAFETY_REPORT_STATUSES,
  VERIFICATION_REJECTION_REASONS,
  type AuthSummaryResponse,
  type ModerationActionType,
  type ModerationOverviewDto,
  type ModerationVerificationItemDto,
  type ModeratorAppealItemDto,
  type ModeratorReportDetailDto,
  type ModeratorReportQueueItemDto,
  type SafetyReportStatus,
  type VerificationRejectionReason,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describeSafetyError,
  formatSafetyDate,
  formatSafetyLabel,
  getSafetyStatusTone,
} from './safety-utils';

export function ModerationWorkspace() {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authState, setAuthState] = useState<'loading' | 'unauth' | 'forbidden' | 'ready'>(
    'loading',
  );
  const [signingOut, setSigningOut] = useState(false);

  const [overview, setOverview] = useState<ModerationOverviewDto | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [queue, setQueue] = useState<ModeratorReportQueueItemDto[]>([]);
  const [selected, setSelected] = useState<ModeratorReportDetailDto | null>(null);
  const [appeals, setAppeals] = useState<ModeratorAppealItemDto[]>([]);
  const [verifications, setVerifications] = useState<ModerationVerificationItemDto[]>([]);
  const [reviewingVerificationId, setReviewingVerificationId] = useState<string | null>(null);
  const [verificationReason, setVerificationReason] =
    useState<VerificationRejectionReason>('DOCUMENT_UNREADABLE');

  const [noteText, setNoteText] = useState('');
  const [actionType, setActionType] = useState<ModerationActionType>('WARNING');
  const [reasonCategory, setReasonCategory] = useState('community_guidelines');
  const [userExplanation, setUserExplanation] = useState('');
  const [durationHours, setDurationHours] = useState('24');
  const [confirmActionOpen, setConfirmActionOpen] = useState(false);

  const [reviewingAppealId, setReviewingAppealId] = useState<string | null>(null);
  const [appealDecisionExplanation, setAppealDecisionExplanation] = useState('');

  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  const loadQueue = useCallback(async (filterStatus: string) => {
    const query = filterStatus ? `?status=${encodeURIComponent(filterStatus)}` : '';
    const [ov, reports] = await Promise.all([
      apiRequest<ModerationOverviewDto>('/moderation/overview'),
      apiRequest<ModeratorReportQueueItemDto[]>(`/moderation/reports${query}`),
    ]);
    setOverview(ov);
    setQueue(reports);
    try {
      const appRows = await apiRequest<ModeratorAppealItemDto[]>('/moderation/appeals');
      setAppeals(appRows);
    } catch {
      // Basic MODERATOR role does not hold appeal-review permission; hide gracefully.
      setAppeals([]);
    }
    try {
      const vRows = await apiRequest<ModerationVerificationItemDto[]>('/moderation/verifications');
      setVerifications(vRows);
    } catch {
      setVerifications([]);
    }
  }, []);

  useEffect(() => {
    async function bootstrap() {
      try {
        const me = await apiRequest<AuthSummaryResponse>('/auth/me');
        setUser(me);
        await loadQueue('');
        setAuthState('ready');
      } catch (err) {
        if (err instanceof ApiClientError && err.statusCode === 401) {
          setAuthState('unauth');
        } else if (err instanceof ApiClientError && err.statusCode === 403) {
          setAuthState('forbidden');
        } else {
          setFeedback({ kind: 'error', message: describeSafetyError(err) });
          setAuthState('ready');
        }
      }
    }
    void bootstrap();
  }, [loadQueue]);

  async function openReport(id: string) {
    setFeedback(null);
    setConfirmActionOpen(false);
    try {
      const detail = await apiRequest<ModeratorReportDetailDto>(
        `/moderation/reports/${encodeURIComponent(id)}`,
      );
      setSelected(detail);
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    }
  }

  async function assignToMe() {
    if (!selected || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(selected.id)}/assign`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await openReport(selected.id);
      await loadQueue(statusFilter);
      setFeedback({ kind: 'success', message: 'Report assigned to you.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(status: SafetyReportStatus) {
    if (!selected || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(selected.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await openReport(selected.id);
      await loadQueue(statusFilter);
      setFeedback({ kind: 'success', message: `Report marked ${formatSafetyLabel(status)}.` });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function submitNote(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected || !noteText.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(selected.id)}/notes`, {
        method: 'POST',
        body: JSON.stringify({ content: noteText.trim() }),
      });
      setNoteText('');
      await openReport(selected.id);
      setFeedback({ kind: 'success', message: 'Internal note added.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function applyAction() {
    if (!selected || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(selected.id)}/actions`, {
        method: 'POST',
        body: JSON.stringify({
          actionType,
          reasonCategory: reasonCategory.trim(),
          userExplanation: userExplanation.trim(),
          ...(actionType === 'TEMPORARY_SUSPENSION'
            ? { durationHours: Number(durationHours) || 24 }
            : {}),
        }),
      });
      setConfirmActionOpen(false);
      setUserExplanation('');
      await openReport(selected.id);
      await loadQueue(statusFilter);
      setFeedback({ kind: 'success', message: 'Moderation action recorded.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function submitAppealDecision(appealId: string, decision: 'UPHELD' | 'OVERTURNED') {
    if (busy || appealDecisionExplanation.trim().length < 10) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/appeals/${encodeURIComponent(appealId)}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          userExplanation: appealDecisionExplanation.trim(),
        }),
      });
      setReviewingAppealId(null);
      setAppealDecisionExplanation('');
      await loadQueue(statusFilter);
      setFeedback({ kind: 'success', message: `Appeal marked ${formatSafetyLabel(decision)}.` });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function submitVerificationDecision(
    requestId: string,
    decision: 'VERIFIED' | 'REJECTED' | 'REQUIRES_RESUBMISSION',
  ) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/verifications/${encodeURIComponent(requestId)}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          ...(decision === 'VERIFIED' ? {} : { rejectionReasonCategory: verificationReason }),
        }),
      });
      setReviewingVerificationId(null);
      await loadQueue(statusFilter);
      setFeedback({
        kind: 'success',
        message: `Verification marked ${formatSafetyLabel(decision)}.`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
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
      setSelected(null);
      setQueue([]);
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
        activePath="/moderation"
      />

      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <h1
          className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Trust &amp; Safety Moderation
        </h1>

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
          <p className="text-sm text-text-secondary">Checking authorization...</p>
        ) : authState === 'unauth' ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h2 className="text-lg font-semibold text-text-primary">Sign in required</h2>
            <Link
              href="/login?next=/moderation"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : authState === 'forbidden' ? (
          <section className="rounded-2xl border border-[#F2C8DC] bg-[#FDF4F8] p-8 text-center">
            <h2 className="text-lg font-semibold text-[#8F3764]">Restricted access</h2>
            <p className="mt-1 text-sm text-[#8F3764]">
              This workspace is restricted to authorized Trust &amp; Safety moderators.
            </p>
            <Link
              href="/safety"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary"
            >
              Go to Safety Center
            </Link>
          </section>
        ) : (
          <>
            {overview ? (
              <section
                aria-label="Moderation queue summary"
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                  <p className="text-xs text-text-secondary">Pending reports</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">
                    {overview.pendingReports}
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                  <p className="text-xs text-text-secondary">Under review</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">
                    {overview.underReviewReports}
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                  <p className="text-xs text-text-secondary">Needs info</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">
                    {overview.needsInfoReports}
                  </p>
                </div>
                <div className="rounded-xl border border-border-subtle bg-bg-primary p-4">
                  <p className="text-xs text-text-secondary">Open appeals</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">
                    {overview.openAppeals}
                  </p>
                </div>
              </section>
            ) : null}

            <section className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-lg font-semibold text-text-primary">Report queue</h2>
                <select
                  id="moderation-status-filter"
                  name="statusFilter"
                  aria-label="Filter reports by status"
                  value={statusFilter}
                  onChange={(e) => {
                    const next = e.target.value;
                    setStatusFilter(next);
                    void loadQueue(next);
                  }}
                  className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-xs"
                >
                  <option value="">All statuses</option>
                  {SAFETY_REPORT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {formatSafetyLabel(s)}
                    </option>
                  ))}
                </select>
              </div>

              {queue.length === 0 ? (
                <p className="text-sm text-text-secondary">No reports match this filter.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {queue.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-text-primary">
                          @{item.targetHandle} · {formatSafetyLabel(item.category)}
                        </p>
                        <p className="mt-0.5 text-text-secondary">
                          {formatSafetyDate(item.createdAt)} ·{' '}
                          {item.assignedToHandle
                            ? `Assigned to @${item.assignedToHandle}`
                            : 'Unassigned'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(item.priority)}`}
                        >
                          {item.priority}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(item.status)}`}
                        >
                          {formatSafetyLabel(item.status)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openReport(item.id)}
                          className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
                        >
                          Review
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {selected ? (
              <section
                aria-label="Selected report detail"
                className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold text-text-primary">
                      Report on @{selected.targetHandle}
                    </h2>
                    <p className="text-xs text-text-secondary">
                      {formatSafetyLabel(selected.category)} · Account:{' '}
                      {selected.targetAccountStatus}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || selected.status === 'CLOSED'}
                      onClick={() => void assignToMe()}
                      className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] px-3 text-xs font-medium text-[#5B41B4]"
                    >
                      Assign to me
                    </button>
                    <button
                      type="button"
                      disabled={busy || selected.status === 'CLOSED'}
                      onClick={() => void changeStatus('CLOSED')}
                      className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-3 text-xs font-medium text-text-primary"
                    >
                      Close report
                    </button>
                  </div>
                </div>

                <p className="rounded-lg border border-[#E7E1F8] bg-[#F5F2FD] px-3 py-2 text-xs text-[#4D36A1]">
                  <strong>Triage ({selected.triage.analysisMode}):</strong> Suggested priority{' '}
                  {selected.triage.suggestedPriority}. {selected.triage.note}
                </p>

                {selected.description ? (
                  <div className="rounded-xl border border-border-subtle bg-bg-secondary p-3 text-xs">
                    <p className="font-semibold text-text-primary">
                      Submitted description (unverified allegation)
                    </p>
                    <p className="mt-1 text-text-secondary">{selected.description}</p>
                  </div>
                ) : null}

                {selected.evidenceRefs.length > 0 ? (
                  <div className="rounded-xl border border-border-subtle bg-bg-secondary p-3 text-xs">
                    <p className="font-semibold text-text-primary">
                      Evidence references (metadata)
                    </p>
                    <ul className="mt-1 list-disc pl-4 text-text-secondary">
                      {selected.evidenceRefs.map((e) => (
                        <li key={e.id}>
                          {formatSafetyLabel(e.evidenceType)}: {e.referenceId}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <form onSubmit={submitNote} className="flex flex-col gap-2">
                  <label
                    htmlFor="moderation-internal-note"
                    className="text-xs font-semibold text-text-primary"
                  >
                    Internal note (private — never shown to users)
                  </label>
                  <textarea
                    id="moderation-internal-note"
                    name="internalNote"
                    rows={2}
                    maxLength={1000}
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                    className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex min-h-[40px] w-fit items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-3.5 text-xs font-medium text-text-primary"
                  >
                    Add note
                  </button>
                </form>

                {selected.notes.length > 0 ? (
                  <ul className="flex flex-col gap-1.5 text-xs">
                    {selected.notes.map((n) => (
                      <li
                        key={n.id}
                        className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2"
                      >
                        <span className="font-medium text-text-primary">
                          @{n.authorHandle ?? 'moderator'}:
                        </span>{' '}
                        <span className="text-text-secondary">{n.content}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4">
                  <h3 className="text-sm font-semibold text-text-primary">Apply action</h3>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <select
                      id="moderation-action-type"
                      name="actionType"
                      aria-label="Enforcement action type"
                      value={actionType}
                      onChange={(e) => setActionType(e.target.value as ModerationActionType)}
                      className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-2.5 text-xs"
                    >
                      {MODERATION_ACTION_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {formatSafetyLabel(t)}
                        </option>
                      ))}
                    </select>
                    <input
                      id="moderation-reason-category"
                      name="reasonCategory"
                      aria-label="Reason category"
                      value={reasonCategory}
                      onChange={(e) => setReasonCategory(e.target.value)}
                      placeholder="reason_category"
                      className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-2.5 text-xs"
                    />
                    {actionType === 'TEMPORARY_SUSPENSION' ? (
                      <input
                        id="moderation-duration-hours"
                        name="durationHours"
                        aria-label="Duration hours"
                        type="number"
                        min={1}
                        max={8760}
                        value={durationHours}
                        onChange={(e) => setDurationHours(e.target.value)}
                        className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-2.5 text-xs"
                      />
                    ) : null}
                  </div>
                  <textarea
                    id="moderation-user-explanation"
                    name="userExplanation"
                    aria-label="User-facing explanation"
                    rows={2}
                    maxLength={500}
                    value={userExplanation}
                    onChange={(e) => setUserExplanation(e.target.value)}
                    placeholder="Safe user-facing explanation (min 10 characters)"
                    className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-xs"
                  />
                  {confirmActionOpen ? (
                    <div
                      role="alertdialog"
                      aria-label="Confirm moderation action"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] p-3 text-xs text-[#8F3764]"
                    >
                      <span>Confirm applying {formatSafetyLabel(actionType)}?</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmActionOpen(false)}
                          className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs text-text-primary"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void applyAction()}
                          className="min-h-[40px] rounded-lg bg-[#A13B6C] px-3 text-xs font-medium text-white"
                        >
                          Confirm
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || userExplanation.trim().length < 10}
                      onClick={() => setConfirmActionOpen(true)}
                      className="inline-flex min-h-[40px] w-fit items-center justify-center rounded-lg bg-accent-violet-dark px-4 text-xs font-medium text-white disabled:opacity-60"
                    >
                      Review &amp; apply
                    </button>
                  )}
                </div>
              </section>
            ) : null}

            {appeals.length > 0 ? (
              <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
                <h2 className="text-lg font-semibold text-text-primary">Appeal queue</h2>
                <ul className="flex flex-col gap-2 text-xs">
                  {appeals.map((a) => (
                    <li
                      key={a.id}
                      className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong>@{a.targetHandle}</strong> · {formatSafetyLabel(a.actionType)}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(a.appealStatus)}`}
                          >
                            {formatSafetyLabel(a.appealStatus)}
                          </span>
                          {a.appealStatus === 'SUBMITTED' || a.appealStatus === 'UNDER_REVIEW' ? (
                            <button
                              type="button"
                              onClick={() => setReviewingAppealId(a.id)}
                              className="min-h-[36px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary"
                            >
                              Decide
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {a.explanation ? (
                        <p className="text-text-secondary">Appellant note: {a.explanation}</p>
                      ) : null}
                      {reviewingAppealId === a.id ? (
                        <div className="flex flex-col gap-2 rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] p-3">
                          <textarea
                            id={`appeal-decision-${a.id}`}
                            name="appealDecisionExplanation"
                            aria-label="Appeal decision explanation"
                            rows={2}
                            maxLength={500}
                            value={appealDecisionExplanation}
                            onChange={(e) => setAppealDecisionExplanation(e.target.value)}
                            placeholder="User-facing decision explanation (min 10 chars)"
                            className="rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1.5 text-xs"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy || appealDecisionExplanation.trim().length < 10}
                              onClick={() => void submitAppealDecision(a.id, 'UPHELD')}
                              className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary disabled:opacity-60"
                            >
                              Uphold
                            </button>
                            <button
                              type="button"
                              disabled={busy || appealDecisionExplanation.trim().length < 10}
                              onClick={() => void submitAppealDecision(a.id, 'OVERTURNED')}
                              className="min-h-[40px] rounded-lg bg-accent-violet-dark px-3 text-xs font-medium text-white disabled:opacity-60"
                            >
                              Overturn
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReviewingAppealId(null);
                                setAppealDecisionExplanation('');
                              }}
                              className="min-h-[40px] rounded-lg px-3 text-xs text-text-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6">
              <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold text-text-primary">
                  Verification metadata queue
                </h2>
                <p className="text-xs text-text-secondary">
                  Metadata only — raw identity documents, selfies, DOB, and email addresses are
                  never stored or exposed here. Reviewers cannot independently verify identity or
                  age; approval is only available when authenticated external provider evidence is
                  recorded. Rejection and resubmission remain available to authorized reviewers.
                </p>
              </div>
              {verifications.length === 0 ? (
                <p className="text-sm text-text-secondary">No verification requests in queue.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-xs">
                  {verifications.map((v) => (
                    <li
                      key={v.id}
                      className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <strong>@{v.userHandle}</strong> · {formatSafetyLabel(v.verificationType)}{' '}
                          {v.providerId ? `· ${v.providerId}` : '· No provider'}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                              v.hasProviderEvidence
                                ? 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
                                : 'border-[#E7E1F8] bg-[#F5F2FD] text-[#5B41B4]'
                            }`}
                          >
                            {v.hasProviderEvidence ? 'Provider-attested' : 'No provider evidence'}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(v.status)}`}
                          >
                            {formatSafetyLabel(v.status)}
                          </span>
                          {v.status === 'PENDING' || v.status === 'IN_REVIEW' ? (
                            <button
                              type="button"
                              onClick={() => setReviewingVerificationId(v.id)}
                              className="min-h-[36px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary"
                            >
                              Review
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {reviewingVerificationId === v.id ? (
                        <div className="flex flex-col gap-2 rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] p-3">
                          {!v.canApprove ? (
                            <p className="text-[11px] font-medium text-[#4D36A1]">
                              Approval is unavailable because authenticated external provider
                              verification evidence is absent or the provider is disabled. You may
                              still request resubmission or reject this request.
                            </p>
                          ) : null}
                          <select
                            id={`verification-reason-${v.id}`}
                            name="rejectionReasonCategory"
                            aria-label="Rejection or resubmission reason category"
                            value={verificationReason}
                            onChange={(e) =>
                              setVerificationReason(e.target.value as VerificationRejectionReason)
                            }
                            className="min-h-[40px] max-w-xs rounded-lg border border-border-subtle bg-bg-primary px-2.5 text-xs"
                          >
                            {VERIFICATION_REJECTION_REASONS.map((r) => (
                              <option key={r} value={r}>
                                {formatSafetyLabel(r)}
                              </option>
                            ))}
                          </select>
                          <div className="flex flex-wrap gap-2">
                            {v.canApprove ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void submitVerificationDecision(v.id, 'VERIFIED')}
                                className="min-h-[40px] rounded-lg bg-accent-violet-dark px-3 text-xs font-medium text-white disabled:opacity-60"
                              >
                                Approve provider-verified result
                              </button>
                            ) : null}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void submitVerificationDecision(v.id, 'REQUIRES_RESUBMISSION')
                              }
                              className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs font-medium text-text-primary disabled:opacity-60"
                            >
                              Request resubmission
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void submitVerificationDecision(v.id, 'REJECTED')}
                              className="min-h-[40px] rounded-lg bg-[#A13B6C] px-3 text-xs font-medium text-white disabled:opacity-60"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => setReviewingVerificationId(null)}
                              className="min-h-[40px] px-3 text-xs text-text-secondary"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : null}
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
