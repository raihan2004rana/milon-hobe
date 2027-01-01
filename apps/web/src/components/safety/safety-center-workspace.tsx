'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  SAFETY_POLICY_DISCLAIMER,
  SAFETY_REPORT_CATEGORIES,
  type AuthSummaryResponse,
  type BlockedUserItem,
  type SafetyReportCategory,
  type UserAppealDto,
  type UserEnforcementNoticeDto,
  type UserReportSummaryDto,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describeSafetyError,
  formatSafetyDate,
  formatSafetyLabel,
  getSafetyStatusTone,
} from './safety-utils';

export function SafetyCenterWorkspace() {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);

  const [blocked, setBlocked] = useState<BlockedUserItem[]>([]);
  const [reports, setReports] = useState<UserReportSummaryDto[]>([]);
  const [notices, setNotices] = useState<UserEnforcementNoticeDto[]>([]);
  const [appeals, setAppeals] = useState<UserAppealDto[]>([]);

  const [blockHandle, setBlockHandle] = useState('');
  const [reportHandle, setReportHandle] = useState('');
  const [reportCategory, setReportCategory] = useState<SafetyReportCategory>('HARASSMENT');
  const [reportDescription, setReportDescription] = useState('');

  const [appealTargetId, setAppealTargetId] = useState<string | null>(null);
  const [appealExplanation, setAppealExplanation] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiRequest<AuthSummaryResponse>('/auth/me');
      setUser(me);
      setAuthRequired(false);

      const [blocksRes, reportsRes, noticesRes, appealsRes] = await Promise.all([
        apiRequest<{ items: BlockedUserItem[] }>('/blocks'),
        apiRequest<UserReportSummaryDto[]>('/safety/reports'),
        apiRequest<UserEnforcementNoticeDto[]>('/safety/enforcement-notices'),
        apiRequest<UserAppealDto[]>('/safety/appeals'),
      ]);
      setBlocked(blocksRes.items ?? []);
      setReports(reportsRes ?? []);
      setNotices(noticesRes ?? []);
      setAppeals(appealsRes ?? []);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else {
        setFeedback({ kind: 'error', message: describeSafetyError(err) });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleBlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!blockHandle.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/blocks', {
        method: 'POST',
        body: JSON.stringify({ handle: blockHandle.trim().toLowerCase() }),
      });
      setBlockHandle('');
      setFeedback({ kind: 'success', message: 'User blocked immediately.' });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleUnblock(handle: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/blocks/${encodeURIComponent(handle)}`, { method: 'DELETE' });
      setFeedback({
        kind: 'success',
        message: 'User unblocked. Previously ended matches or connections are not restored.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleReport(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!reportHandle.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/safety/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetHandle: reportHandle.trim().toLowerCase(),
          category: reportCategory,
          ...(reportDescription.trim() ? { description: reportDescription.trim() } : {}),
        }),
      });
      setReportHandle('');
      setReportDescription('');
      setFeedback({
        kind: 'success',
        message:
          'Report submitted for human review. Your identity remains private from the reported user.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', message: describeSafetyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleAppealSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!appealTargetId || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/safety/appeals', {
        method: 'POST',
        body: JSON.stringify({
          moderationActionId: appealTargetId,
          ...(appealExplanation.trim() ? { explanation: appealExplanation.trim() } : {}),
        }),
      });
      setAppealTargetId(null);
      setAppealExplanation('');
      setFeedback({ kind: 'success', message: 'Appeal submitted for independent review.' });
      await loadAll();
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
      setAuthRequired(true);
      setBlocked([]);
      setReports([]);
      setNotices([]);
      setAppeals([]);
      setFeedback(null);
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/safety"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <section className="flex flex-col gap-2">
          <h1
            className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Safety Center
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-text-secondary">
            Manage blocked accounts, submit confidential safety reports, view your own report
            status, and appeal eligible enforcement notices.
          </p>
        </section>

        <p className="rounded-xl border border-border-subtle bg-bg-primary px-4 py-3 text-xs leading-relaxed text-text-secondary">
          {SAFETY_POLICY_DISCLAIMER}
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

        {loading ? (
          <div
            className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center"
            role="status"
          >
            <p className="text-sm text-text-secondary">Loading Safety Center...</p>
          </div>
        ) : authRequired ? (
          <section className="flex flex-col items-center gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h2 className="text-xl font-semibold text-text-primary">Sign in required</h2>
            <p className="max-w-md text-sm text-text-secondary">
              Safety controls, reports, and appeals are private to your authenticated account.
            </p>
            <Link
              href="/login?next=/safety"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : (
          <>
            {/* Submit a report */}
            <section
              aria-label="Submit a safety report"
              className="rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Submit a report
              </h2>
              <p className="mt-1 text-xs text-text-secondary">
                Reports are confidential allegations reviewed by authorized humans. Binary file or
                screenshot uploads are not enabled yet.
              </p>
              <form onSubmit={handleReport} className="mt-4 flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-medium text-text-primary">
                    User handle
                    <input
                      id="report-handle"
                      name="reportHandle"
                      type="text"
                      required
                      value={reportHandle}
                      onChange={(e) => setReportHandle(e.target.value)}
                      placeholder="example_handle"
                      className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm font-normal"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-text-primary">
                    Category
                    <select
                      id="report-category"
                      name="reportCategory"
                      value={reportCategory}
                      onChange={(e) => setReportCategory(e.target.value as SafetyReportCategory)}
                      className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm font-normal"
                    >
                      {SAFETY_REPORT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {formatSafetyLabel(cat)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="flex flex-col gap-1 text-xs font-medium text-text-primary">
                  Optional context (max 1000 characters)
                  <textarea
                    id="report-description"
                    name="reportDescription"
                    rows={3}
                    maxLength={1000}
                    value={reportDescription}
                    onChange={(e) => setReportDescription(e.target.value)}
                    placeholder="Briefly describe what happened (optional)."
                    className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm font-normal"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95 disabled:opacity-60"
                >
                  Submit confidential report
                </button>
              </form>
            </section>

            {/* Block management */}
            <section
              aria-label="Manage blocked users"
              className="flex flex-col gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <div>
                <h2
                  className="text-lg font-semibold text-text-primary"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Blocked users ({blocked.length})
                </h2>
                <p className="mt-1 text-xs text-text-secondary">
                  Blocking stops future matching and ends any active Exclusive Connection
                  immediately. Unblocking never restores previously ended connections.
                </p>
              </div>
              <form onSubmit={handleBlock} className="flex flex-col gap-2 sm:flex-row">
                <label htmlFor="block-handle" className="sr-only">
                  Handle to block
                </label>
                <input
                  id="block-handle"
                  name="blockHandle"
                  type="text"
                  required
                  value={blockHandle}
                  onChange={(e) => setBlockHandle(e.target.value)}
                  placeholder="Enter handle to block"
                  className="min-h-[44px] flex-1 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-4 py-2 text-xs font-semibold text-[#8F3764] hover:opacity-90 disabled:opacity-60"
                >
                  Block user
                </button>
              </form>

              {blocked.length === 0 ? (
                <p className="text-sm text-text-secondary">You have not blocked anyone.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {blocked.map((item) => (
                    <li
                      key={item.handle}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3"
                    >
                      <span className="text-sm text-text-primary">
                        <strong>{item.displayName}</strong>{' '}
                        <span className="text-text-secondary">@{item.handle}</span>
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUnblock(item.handle)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary"
                      >
                        Unblock
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Report history */}
            <section
              aria-label="Your submitted reports"
              className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Your reports ({reports.length})
              </h2>
              {reports.length === 0 ? (
                <p className="text-sm text-text-secondary">You have not submitted any reports.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {reports.map((rep) => (
                    <li
                      key={rep.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-text-primary">
                          @{rep.targetHandle} · {formatSafetyLabel(rep.category)}
                        </p>
                        <p className="mt-0.5 text-text-secondary">
                          Submitted {formatSafetyDate(rep.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(rep.status)}`}
                      >
                        {formatSafetyLabel(rep.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Enforcement notices & Appeals */}
            <section
              aria-label="Enforcement notices and appeals"
              className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Enforcement notices &amp; appeals
              </h2>
              {notices.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  No enforcement notices on your account.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {notices.map((notice) => (
                    <article
                      key={notice.id}
                      className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-secondary p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-sm text-text-primary">
                          {formatSafetyLabel(notice.actionType)}
                        </strong>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(notice.status)}`}
                        >
                          {formatSafetyLabel(notice.status)}
                        </span>
                      </div>
                      <p className="text-text-secondary">{notice.userExplanation}</p>
                      {notice.expiresAt ? (
                        <p className="text-text-secondary">
                          Expires: {formatSafetyDate(notice.expiresAt)}
                        </p>
                      ) : null}
                      {notice.canAppeal ? (
                        <button
                          type="button"
                          onClick={() => setAppealTargetId(notice.id)}
                          className="mt-1 inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg border border-[#DCD4F4] bg-bg-primary px-3.5 py-1.5 text-xs font-medium text-[#5B41B4]"
                        >
                          Submit appeal
                        </button>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}

              {appealTargetId ? (
                <form
                  onSubmit={handleAppealSubmit}
                  className="flex flex-col gap-2 rounded-xl border border-[#DCD4F4] bg-[#F5F2FD] p-4"
                >
                  <label className="flex flex-col gap-1 text-xs font-medium text-[#4D36A1]">
                    Optional appeal explanation
                    <textarea
                      id="appeal-explanation"
                      name="appealExplanation"
                      rows={3}
                      maxLength={1000}
                      value={appealExplanation}
                      onChange={(e) => setAppealExplanation(e.target.value)}
                      className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal text-text-primary"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white"
                    >
                      Send appeal
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAppealTargetId(null);
                        setAppealExplanation('');
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : null}

              {appeals.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {appeals.map((appeal) => (
                    <li
                      key={appeal.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-2.5 text-xs"
                    >
                      <span className="text-text-primary">
                        Appeal for {formatSafetyLabel(appeal.actionType)}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getSafetyStatusTone(appeal.status)}`}
                      >
                        {formatSafetyLabel(appeal.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
