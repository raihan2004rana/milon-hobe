'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ACCOUNT_STATUSES,
  ADMIN_REASON_CATEGORIES,
  ASSIGNABLE_STAFF_ROLES,
  SAFETY_REPORT_STATUSES,
  VERIFICATION_REJECTION_REASONS,
  type AdminAnalyticsResponseDto,
  type AdminAuditLogItemDto,
  type AdminMeResponse,
  type AdminOverviewDto,
  type AdminPaginatedResponse,
  type AdminReasonCategory,
  type AdminSettingsDto,
  type AdminSystemHealthDto,
  type AdminUserDetailDto,
  type AdminUserSummaryDto,
  type AuthSummaryResponse,
  type ModerationActionType,
  type ModerationVerificationItemDto,
  type ModeratorAppealItemDto,
  type ModeratorReportDetailDto,
  type ModeratorReportQueueItemDto,
  type SafetyReportStatus,
  type UserRole,
  type VerificationRejectionReason,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  computeBarPercent,
  formatAdminLabel,
  formatIsoDateTime,
  getVisibleAdminNav,
  statusBadgeClass,
  type AdminSectionId,
} from './admin-utils';

export function AdminDashboard() {
  const [authUser, setAuthUser] = useState<AuthSummaryResponse | null>(null);
  const [adminMe, setAdminMe] = useState<AdminMeResponse | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [accessState, setAccessState] = useState<'ready' | 'unauthenticated' | 'forbidden'>(
    'ready',
  );
  const [signingOut, setSigningOut] = useState(false);

  const [section, setSection] = useState<AdminSectionId>('overview');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  // Section data
  const [overview, setOverview] = useState<AdminOverviewDto | null>(null);
  const [usersData, setUsersData] = useState<AdminPaginatedResponse<AdminUserSummaryDto> | null>(
    null,
  );
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [selectedUser, setSelectedUser] = useState<AdminUserDetailDto | null>(null);
  const [statusTarget, setStatusTarget] = useState<'ACTIVE' | 'RESTRICTED' | 'SUSPENDED'>(
    'RESTRICTED',
  );
  const [statusReason, setStatusReason] = useState<AdminReasonCategory>('SAFETY_PRECAUTION');
  const [statusExplanation, setStatusExplanation] = useState('');
  const [statusDurationHours, setStatusDurationHours] = useState('24');
  const [grantRoleValue, setGrantRoleValue] = useState<Exclude<UserRole, 'USER'>>('MODERATOR');
  const [grantRoleReason, setGrantRoleReason] = useState('');
  const [revokeConfirmRole, setRevokeConfirmRole] = useState<Exclude<UserRole, 'USER'> | null>(
    null,
  );
  const [revokeReason, setRevokeReason] = useState('');

  const [reports, setReports] = useState<ModeratorReportQueueItemDto[]>([]);
  const [reportStatusFilter, setReportStatusFilter] = useState<string>('');
  const [selectedReport, setSelectedReport] = useState<ModeratorReportDetailDto | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [actionType, setActionType] = useState<ModerationActionType>('WARNING');
  const [actionReason, setActionReason] = useState('POLICY_VIOLATION');
  const [actionExplanation, setActionExplanation] = useState('');

  const [verifications, setVerifications] = useState<ModerationVerificationItemDto[]>([]);
  const [verifRejectReason, setVerifRejectReason] =
    useState<VerificationRejectionReason>('PROVIDER_INCONCLUSIVE');

  const [appeals, setAppeals] = useState<ModeratorAppealItemDto[]>([]);
  const [appealExplanation, setAppealExplanation] = useState<Record<string, string>>({});

  const [auditLogs, setAuditLogs] = useState<AdminPaginatedResponse<AdminAuditLogItemDto> | null>(
    null,
  );
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditPage, setAuditPage] = useState(1);

  const [health, setHealth] = useState<AdminSystemHealthDto | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalyticsResponseDto | null>(null);
  const [settings, setSettings] = useState<AdminSettingsDto | null>(null);
  const [busy, setBusy] = useState(false);

  const hasPerm = useCallback(
    (perm: string) => Boolean(adminMe?.permissions.includes(perm as never)),
    [adminMe],
  );

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const me = await apiRequest<AuthSummaryResponse>('/auth/me');
        if (!active) return;
        setAuthUser(me);
        try {
          const staff = await apiRequest<AdminMeResponse>('/admin/me');
          if (!active) return;
          setAdminMe(staff);
          setAccessState('ready');
        } catch (err) {
          if (!active) return;
          if (err instanceof ApiClientError && err.statusCode === 403) {
            setAccessState('forbidden');
          } else {
            setAccessState('unauthenticated');
          }
        }
      } catch {
        if (!active) return;
        setAccessState('unauthenticated');
      } finally {
        if (active) setLoadingAuth(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, []);

  const loadSectionData = useCallback(
    async (target: AdminSectionId) => {
      if (!adminMe) return;
      setFeedback(null);
      try {
        if (target === 'overview') {
          const data = await apiRequest<AdminOverviewDto>('/admin/overview');
          setOverview(data);
        } else if (target === 'users' || target === 'restrictions') {
          const params = new URLSearchParams({
            page: String(target === 'restrictions' ? 1 : userPage),
            limit: '20',
          });
          if (target === 'restrictions') {
            params.set('status', userStatusFilter || 'SUSPENDED');
          } else {
            if (userSearch.trim()) params.set('search', userSearch.trim());
            if (userStatusFilter) params.set('status', userStatusFilter);
            if (userRoleFilter) params.set('role', userRoleFilter);
          }
          const data = await apiRequest<AdminPaginatedResponse<AdminUserSummaryDto>>(
            `/admin/users?${params.toString()}`,
          );
          setUsersData(data);
        } else if (target === 'moderation') {
          const qs = reportStatusFilter ? `?status=${encodeURIComponent(reportStatusFilter)}` : '';
          const data = await apiRequest<ModeratorReportQueueItemDto[]>(`/moderation/reports${qs}`);
          setReports(data);
        } else if (target === 'verification') {
          const data = await apiRequest<ModerationVerificationItemDto[]>(
            '/moderation/verifications',
          );
          setVerifications(data);
        } else if (target === 'appeals') {
          const data = await apiRequest<ModeratorAppealItemDto[]>('/moderation/appeals');
          setAppeals(data);
        } else if (target === 'audit') {
          const params = new URLSearchParams({ page: String(auditPage), limit: '20' });
          if (auditActionFilter.trim()) {
            params.set('action', auditActionFilter.trim().toUpperCase());
          }
          const data = await apiRequest<AdminPaginatedResponse<AdminAuditLogItemDto>>(
            `/admin/audit-logs?${params.toString()}`,
          );
          setAuditLogs(data);
        } else if (target === 'health') {
          const data = await apiRequest<AdminSystemHealthDto>('/admin/health');
          setHealth(data);
        } else if (target === 'analytics') {
          const data = await apiRequest<AdminAnalyticsResponseDto>('/admin/analytics');
          setAnalytics(data);
        } else if (target === 'settings') {
          const data = await apiRequest<AdminSettingsDto>('/admin/settings');
          setSettings(data);
        }
      } catch (err) {
        setFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unable to load administrative data.',
        });
      }
    },
    [
      adminMe,
      auditActionFilter,
      auditPage,
      reportStatusFilter,
      userPage,
      userRoleFilter,
      userSearch,
      userStatusFilter,
    ],
  );

  useEffect(() => {
    if (accessState === 'ready' && adminMe) {
      void loadSectionData(section);
    }
  }, [accessState, adminMe, loadSectionData, section]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Ignore logout errors while clearing client view
    } finally {
      setAuthUser(null);
      setAdminMe(null);
      setAccessState('unauthenticated');
      setSigningOut(false);
    }
  }

  async function openUserDetail(id: string) {
    setBusy(true);
    try {
      const detail = await apiRequest<AdminUserDetailDto>(`/admin/users/${encodeURIComponent(id)}`);
      setSelectedUser(detail);
      setStatusExplanation('');
      setRevokeConfirmRole(null);
      setRevokeReason('');
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Could not load user detail.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitStatusChange(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedUser) return;
    setBusy(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        targetStatus: statusTarget,
        reasonCategory: statusReason,
        explanation: statusExplanation.trim(),
      };
      if (statusTarget === 'SUSPENDED' && statusDurationHours.trim()) {
        payload['durationHours'] = Number(statusDurationHours);
      }
      await apiRequest(`/admin/users/${encodeURIComponent(selectedUser.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setFeedback({
        kind: 'success',
        message: `Account status updated to ${statusTarget} and logged in immutable audit trail.`,
      });
      await openUserDetail(selectedUser.id);
      await loadSectionData(section);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to update account status.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitGrantRole(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedUser) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/admin/users/${encodeURIComponent(selectedUser.id)}/roles`, {
        method: 'POST',
        body: JSON.stringify({ role: grantRoleValue, reason: grantRoleReason.trim() }),
      });
      setGrantRoleReason('');
      setFeedback({
        kind: 'success',
        message: `Granted ${grantRoleValue} role and recorded audit event.`,
      });
      await openUserDetail(selectedUser.id);
      await loadSectionData(section);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to grant role.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitRevokeRole(role: Exclude<UserRole, 'USER'>) {
    if (!selectedUser || revokeReason.trim().length < 10) {
      setFeedback({ kind: 'error', message: 'Provide a reason (min 10 characters) to revoke.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(
        `/admin/users/${encodeURIComponent(selectedUser.id)}/roles/${encodeURIComponent(role)}`,
        {
          method: 'DELETE',
          body: JSON.stringify({ reason: revokeReason.trim() }),
        },
      );
      setRevokeConfirmRole(null);
      setRevokeReason('');
      setFeedback({
        kind: 'success',
        message: `Revoked ${role} role and recorded audit event.`,
      });
      await openUserDetail(selectedUser.id);
      await loadSectionData(section);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to revoke role.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function openReportDetail(id: string) {
    setBusy(true);
    try {
      const detail = await apiRequest<ModeratorReportDetailDto>(
        `/moderation/reports/${encodeURIComponent(id)}`,
      );
      setSelectedReport(detail);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to load report details.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function updateReportStatus(reportId: string, nextStatus: SafetyReportStatus) {
    setBusy(true);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(reportId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setFeedback({ kind: 'success', message: `Report transitioned to ${nextStatus}.` });
      await openReportDetail(reportId);
      await loadSectionData('moderation');
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Report status update failed.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function addReportNote(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedReport || !noteInput.trim()) return;
    setBusy(true);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(selectedReport.id)}/notes`, {
        method: 'POST',
        body: JSON.stringify({ content: noteInput.trim() }),
      });
      setNoteInput('');
      setFeedback({ kind: 'success', message: 'Internal review note added.' });
      await openReportDetail(selectedReport.id);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to add internal note.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function applyReportAction(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedReport) return;
    setBusy(true);
    try {
      await apiRequest(`/moderation/reports/${encodeURIComponent(selectedReport.id)}/actions`, {
        method: 'POST',
        body: JSON.stringify({
          actionType,
          reasonCategory: actionReason,
          userExplanation: actionExplanation.trim(),
        }),
      });
      setActionExplanation('');
      setFeedback({ kind: 'success', message: `Enforcement action ${actionType} recorded.` });
      await openReportDetail(selectedReport.id);
      await loadSectionData('moderation');
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to apply moderation action.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function reviewVerification(
    requestId: string,
    decision: 'REJECTED' | 'REQUIRES_RESUBMISSION' | 'VERIFIED',
  ) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/moderation/verifications/${encodeURIComponent(requestId)}/review`, {
        method: 'POST',
        body: JSON.stringify(
          decision === 'VERIFIED'
            ? { decision }
            : { decision, rejectionReasonCategory: verifRejectReason },
        ),
      });
      setFeedback({ kind: 'success', message: `Verification decision ${decision} recorded.` });
      await loadSectionData('verification');
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Verification decision rejected.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function decideAppeal(appealId: string, decision: 'UPHELD' | 'OVERTURNED') {
    const text = (appealExplanation[appealId] ?? '').trim();
    if (text.length < 10) {
      setFeedback({ kind: 'error', message: 'Provide an explanation (min 10 characters).' });
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/moderation/appeals/${encodeURIComponent(appealId)}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, userExplanation: text }),
      });
      setFeedback({ kind: 'success', message: `Appeal ${decision}.` });
      await loadSectionData('appeals');
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Appeal decision rejected.',
      });
    } finally {
      setBusy(false);
    }
  }

  const navItems = adminMe ? getVisibleAdminNav(adminMe.permissions) : [];

  return (
    <div className="min-h-screen bg-bg-secondary text-text-primary">
      <DiscoverHeader
        user={authUser}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/admin"
      />

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
        {loadingAuth ? (
          <div className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center text-sm text-text-secondary">
            Verifying administrative session…
          </div>
        ) : accessState === 'unauthenticated' ? (
          <div className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h1 className="text-xl font-semibold">Sign in required</h1>
            <p className="mt-2 text-sm text-text-secondary">
              Sign in with an authorized staff account to access the Admin Console.
            </p>
            <Link
              href="/login?next=/admin"
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-accent-violet-dark px-5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </div>
        ) : accessState === 'forbidden' ? (
          <div className="rounded-2xl border border-[#F2C8DC] bg-[#FDF4F8] p-8 text-center">
            <h1 className="text-xl font-semibold text-[#8F3764]">Access denied</h1>
            <p className="mt-2 text-sm text-[#8F3764]">
              Your account does not hold administrative permissions. Every administrative API
              enforces strict server-side authorization.
            </p>
            <Link
              href="/discover"
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-[#F2C8DC] bg-bg-primary px-5 text-sm font-medium text-[#8F3764]"
            >
              Return to Discover
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-bg-primary px-5 py-4">
              <div>
                <h1
                  className="text-xl font-semibold sm:text-2xl"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Admin Console
                </h1>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Signed in as @{adminMe?.handle} · Roles:{' '}
                  {(adminMe?.roles ?? []).map(formatAdminLabel).join(', ')}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadSectionData(section)}
                className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-4 text-xs font-medium text-text-primary hover:bg-[#ECECF2]"
              >
                Refresh view
              </button>
            </div>

            {feedback ? (
              <div
                role={feedback.kind === 'error' ? 'alert' : 'status'}
                className={`rounded-xl border px-4 py-3 text-sm ${
                  feedback.kind === 'error'
                    ? 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]'
                    : 'border-[#C6EBD7] bg-[#F1FBF6] text-[#176841]'
                }`}
              >
                {feedback.message}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[240px_1fr]">
              <nav
                aria-label="Admin Console sections"
                className="flex gap-1.5 overflow-x-auto rounded-2xl border border-border-subtle bg-bg-primary p-2 lg:flex-col lg:self-start"
              >
                {navItems.map((item) => {
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => {
                        setSection(item.id);
                        setSelectedUser(null);
                        setSelectedReport(null);
                        if (item.id === 'restrictions') {
                          setUserStatusFilter('SUSPENDED');
                        }
                      }}
                      className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-xl px-3.5 text-left text-sm font-medium transition-colors lg:w-full ${
                        active
                          ? 'bg-[#F5F2FD] text-[#5B41B4]'
                          : 'text-text-secondary hover:bg-bg-secondary hover:text-text-primary'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <section className="flex min-w-0 flex-col gap-4">
                {section === 'overview' && overview ? (
                  <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {[
                        ['Total accounts', overview.totalUsers],
                        ['Active accounts', overview.activeUsers],
                        ['Restricted', overview.restrictedUsers],
                        ['Suspended', overview.suspendedUsers],
                        ['Open reports', overview.openReports],
                        ['Pending appeals', overview.pendingAppeals],
                        ['Pending verifications', overview.pendingVerificationRequests],
                        ['Active connections', overview.activeExclusiveConnections],
                        ['Pending email verify', overview.pendingVerificationUsers],
                      ].map(([label, value]) => (
                        <div
                          key={String(label)}
                          className="rounded-2xl border border-border-subtle bg-bg-primary p-4"
                        >
                          <p className="text-xs text-text-secondary">{label}</p>
                          <p className="mt-1 text-2xl font-semibold text-text-primary">{value}</p>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-5">
                      <h2 className="text-sm font-semibold">Core dependency status</h2>
                      <div className="mt-3 flex flex-wrap gap-2 text-xs">
                        <span
                          className={`rounded-full border px-3 py-1 font-medium ${statusBadgeClass(overview.systemStatus.database)}`}
                        >
                          PostgreSQL: {overview.systemStatus.database}
                        </span>
                        <span
                          className={`rounded-full border px-3 py-1 font-medium ${statusBadgeClass(overview.systemStatus.redis)}`}
                        >
                          Redis: {overview.systemStatus.redis}
                        </span>
                        <span className="rounded-full border border-border-subtle bg-bg-secondary px-3 py-1 text-text-secondary">
                          Updated {formatIsoDateTime(overview.generatedAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : null}

                {(section === 'users' || section === 'restrictions') && (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-border-subtle bg-bg-primary p-4">
                      {section === 'users' ? (
                        <input
                          type="search"
                          aria-label="Search users"
                          placeholder="Handle, name, or email prefix"
                          value={userSearch}
                          onChange={(e) => {
                            setUserSearch(e.target.value);
                            setUserPage(1);
                          }}
                          className="min-h-[44px] flex-1 rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                        />
                      ) : null}
                      <select
                        aria-label="Filter account status"
                        value={userStatusFilter}
                        onChange={(e) => {
                          setUserStatusFilter(e.target.value);
                          setUserPage(1);
                        }}
                        className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                      >
                        {section === 'users' ? <option value="">All statuses</option> : null}
                        {(section === 'restrictions'
                          ? (['SUSPENDED', 'RESTRICTED'] as const)
                          : ACCOUNT_STATUSES
                        ).map((s) => (
                          <option key={s} value={s}>
                            {formatAdminLabel(s)}
                          </option>
                        ))}
                      </select>
                      {section === 'users' ? (
                        <select
                          aria-label="Filter role"
                          value={userRoleFilter}
                          onChange={(e) => {
                            setUserRoleFilter(e.target.value);
                            setUserPage(1);
                          }}
                          className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                        >
                          <option value="">All roles</option>
                          {(['USER', ...ASSIGNABLE_STAFF_ROLES] as const).map((r) => (
                            <option key={r} value={r}>
                              {formatAdminLabel(r)}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void loadSectionData(section)}
                        className="min-h-[44px] rounded-xl bg-accent-violet-dark px-4 text-sm font-medium text-white"
                      >
                        Apply
                      </button>
                    </div>

                    <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-bg-primary">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead className="border-b border-border-subtle bg-bg-secondary text-xs text-text-secondary">
                          <tr>
                            <th className="px-4 py-3 font-medium">User</th>
                            <th className="px-4 py-3 font-medium">Email (masked)</th>
                            <th className="px-4 py-3 font-medium">Status</th>
                            <th className="px-4 py-3 font-medium">Roles</th>
                            <th className="px-4 py-3 font-medium">Flags</th>
                            <th className="px-4 py-3 font-medium">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {(usersData?.items ?? []).length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="px-4 py-8 text-center text-sm text-text-secondary"
                              >
                                No accounts match the current filter.
                              </td>
                            </tr>
                          ) : (
                            (usersData?.items ?? []).map((u) => (
                              <tr key={u.id}>
                                <td className="px-4 py-3">
                                  <p className="font-medium text-text-primary">{u.displayName}</p>
                                  <p className="text-xs text-text-secondary">@{u.handle}</p>
                                </td>
                                <td className="px-4 py-3 text-xs text-text-secondary">
                                  {u.maskedEmail}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(u.accountStatus)}`}
                                  >
                                    {formatAdminLabel(u.accountStatus)}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-xs text-text-secondary">
                                  {u.roles.length > 0
                                    ? u.roles.map(formatAdminLabel).join(', ')
                                    : 'User'}
                                </td>
                                <td className="px-4 py-3 text-xs text-text-secondary">
                                  {u.openReportsAgainst} reports · {u.activeModerationActions}{' '}
                                  actions
                                </td>
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    onClick={() => void openUserDetail(u.id)}
                                    className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-xs font-medium text-text-primary"
                                  >
                                    Manage
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    {usersData && usersData.totalPages > 1 ? (
                      <div className="flex items-center justify-between text-xs text-text-secondary">
                        <span>
                          Page {usersData.page} of {usersData.totalPages} ({usersData.total} total)
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={userPage <= 1}
                            onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                            className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-3 disabled:opacity-50"
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            disabled={userPage >= usersData.totalPages}
                            onClick={() => setUserPage((p) => p + 1)}
                            className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-3 disabled:opacity-50"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {selectedUser ? (
                      <div className="flex flex-col gap-4 rounded-2xl border border-[#DCD4F4] bg-bg-primary p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="text-base font-semibold">
                              {selectedUser.displayName} (@{selectedUser.handle})
                            </h2>
                            <p className="text-xs text-text-secondary">
                              {selectedUser.maskedEmail} · Country: {selectedUser.countryCode} ·
                              Visibility: {formatAdminLabel(selectedUser.profileVisibility)} · Last
                              active: {formatIsoDateTime(selectedUser.lastActiveAt)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedUser(null)}
                            className="min-h-[40px] rounded-lg border border-border-subtle px-3 text-xs"
                          >
                            Close
                          </button>
                        </div>
                        <p className="rounded-xl bg-bg-secondary px-3 py-2 text-xs text-text-secondary">
                          Privacy boundary: DOB, gender identity, sexual orientation, password
                          hashes, session tokens, and personality results are never exposed to staff
                          APIs.
                        </p>

                        {hasPerm('users.manage_status') ? (
                          <form
                            onSubmit={submitStatusChange}
                            className="flex flex-col gap-2.5 rounded-xl border border-border-subtle p-4"
                          >
                            <h3 className="text-sm font-semibold">Update account status</h3>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <select
                                aria-label="Target status"
                                value={statusTarget}
                                onChange={(e) =>
                                  setStatusTarget(
                                    e.target.value as 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED',
                                  )
                                }
                                className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                              >
                                <option value="ACTIVE">Active (restore)</option>
                                <option value="RESTRICTED">Restricted</option>
                                <option value="SUSPENDED">Suspended</option>
                              </select>
                              <select
                                aria-label="Reason category"
                                value={statusReason}
                                onChange={(e) =>
                                  setStatusReason(e.target.value as AdminReasonCategory)
                                }
                                className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                              >
                                {ADMIN_REASON_CATEGORIES.map((r) => (
                                  <option key={r} value={r}>
                                    {formatAdminLabel(r)}
                                  </option>
                                ))}
                              </select>
                              {statusTarget === 'SUSPENDED' ? (
                                <input
                                  type="number"
                                  min={1}
                                  max={8760}
                                  aria-label="Duration hours"
                                  value={statusDurationHours}
                                  onChange={(e) => setStatusDurationHours(e.target.value)}
                                  placeholder="Hours (optional)"
                                  className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                                />
                              ) : null}
                            </div>
                            <textarea
                              rows={2}
                              required
                              minLength={10}
                              maxLength={500}
                              value={statusExplanation}
                              onChange={(e) => setStatusExplanation(e.target.value)}
                              placeholder="Required administrative explanation (min 10 chars)"
                              className="rounded-xl border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
                            />
                            <button
                              type="submit"
                              disabled={busy}
                              className="min-h-[44px] self-start rounded-xl bg-accent-violet-dark px-4 text-sm font-medium text-white disabled:opacity-60"
                            >
                              Confirm status change
                            </button>
                          </form>
                        ) : null}

                        {hasPerm('roles.manage') ? (
                          <div className="flex flex-col gap-3 rounded-xl border border-border-subtle p-4">
                            <h3 className="text-sm font-semibold">
                              Role assignments (SUPER_ADMIN only)
                            </h3>
                            <div className="flex flex-wrap gap-2">
                              {selectedUser.roles.length === 0 ? (
                                <span className="text-xs text-text-secondary">
                                  Standard user (no elevated roles)
                                </span>
                              ) : (
                                selectedUser.roles
                                  .filter((r): r is Exclude<UserRole, 'USER'> => r !== 'USER')
                                  .map((r) => (
                                    <span
                                      key={r}
                                      className="inline-flex items-center gap-2 rounded-full border border-[#DCD4F4] bg-[#F5F2FD] px-3 py-1 text-xs font-medium text-[#5B41B4]"
                                    >
                                      {formatAdminLabel(r)}
                                      <button
                                        type="button"
                                        onClick={() => setRevokeConfirmRole(r)}
                                        className="text-[#8F3764] underline"
                                      >
                                        Revoke
                                      </button>
                                    </span>
                                  ))
                              )}
                            </div>

                            {revokeConfirmRole ? (
                              <div className="flex flex-col gap-2 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] p-3">
                                <p className="text-xs font-medium text-[#8F3764]">
                                  Revoke {revokeConfirmRole} — reason required:
                                </p>
                                <input
                                  type="text"
                                  value={revokeReason}
                                  onChange={(e) => setRevokeReason(e.target.value)}
                                  placeholder="Reason for role revocation (min 10 chars)"
                                  className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-xs"
                                />
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void submitRevokeRole(revokeConfirmRole)}
                                    className="min-h-[40px] rounded-lg bg-[#A13B6C] px-3 text-xs font-medium text-white"
                                  >
                                    Confirm revoke
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRevokeConfirmRole(null)}
                                    className="min-h-[40px] px-3 text-xs text-text-secondary"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : null}

                            <form onSubmit={submitGrantRole} className="flex flex-wrap gap-2">
                              <select
                                aria-label="Role to grant"
                                value={grantRoleValue}
                                onChange={(e) =>
                                  setGrantRoleValue(e.target.value as Exclude<UserRole, 'USER'>)
                                }
                                className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                              >
                                {ASSIGNABLE_STAFF_ROLES.map((r) => (
                                  <option key={r} value={r}>
                                    {formatAdminLabel(r)}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                required
                                minLength={10}
                                maxLength={240}
                                value={grantRoleReason}
                                onChange={(e) => setGrantRoleReason(e.target.value)}
                                placeholder="Reason for granting role (min 10 chars)"
                                className="min-h-[44px] flex-1 rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                              />
                              <button
                                type="submit"
                                disabled={busy}
                                className="min-h-[44px] rounded-xl bg-accent-violet-dark px-4 text-sm font-medium text-white"
                              >
                                Grant role
                              </button>
                            </form>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}

                {section === 'moderation' && (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border-subtle bg-bg-primary p-4">
                      <select
                        aria-label="Filter report status"
                        value={reportStatusFilter}
                        onChange={(e) => setReportStatusFilter(e.target.value)}
                        className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                      >
                        <option value="">All report statuses</option>
                        {SAFETY_REPORT_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {formatAdminLabel(s)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void loadSectionData('moderation')}
                        className="min-h-[44px] rounded-xl bg-accent-violet-dark px-4 text-sm font-medium text-white"
                      >
                        Refresh queue
                      </button>
                    </div>

                    <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-bg-primary">
                      <table className="w-full min-w-[600px] text-left text-sm">
                        <thead className="border-b border-border-subtle bg-bg-secondary text-xs text-text-secondary">
                          <tr>
                            <th className="px-4 py-3 font-medium">Target</th>
                            <th className="px-4 py-3 font-medium">Category</th>
                            <th className="px-4 py-3 font-medium">Priority</th>
                            <th className="px-4 py-3 font-medium">Status</th>
                            <th className="px-4 py-3 font-medium">Evidence</th>
                            <th className="px-4 py-3 font-medium">Inspect</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {reports.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-text-secondary">
                                No safety reports in this queue.
                              </td>
                            </tr>
                          ) : (
                            reports.map((r) => (
                              <tr key={r.id}>
                                <td className="px-4 py-3 font-medium">@{r.targetHandle}</td>
                                <td className="px-4 py-3 text-xs">
                                  {formatAdminLabel(r.category)}
                                </td>
                                <td className="px-4 py-3 text-xs">{r.priority}</td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-block rounded-full border px-2.5 py-0.5 text-xs ${statusBadgeClass(r.status)}`}
                                  >
                                    {formatAdminLabel(r.status)}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-xs">{r.evidenceCount} ref(s)</td>
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    onClick={() => void openReportDetail(r.id)}
                                    className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-xs font-medium"
                                  >
                                    Review
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    {selectedReport ? (
                      <div className="flex flex-col gap-4 rounded-2xl border border-[#DCD4F4] bg-bg-primary p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="text-base font-semibold">
                              Report against @{selectedReport.targetHandle}
                            </h2>
                            <p className="text-xs text-text-secondary">
                              {formatAdminLabel(selectedReport.category)} · Priority:{' '}
                              {selectedReport.priority} · Evidence: metadata references only (no
                              binary uploads)
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedReport(null)}
                            className="min-h-[40px] rounded-lg border border-border-subtle px-3 text-xs"
                          >
                            Close
                          </button>
                        </div>
                        <p className="rounded-xl bg-bg-secondary p-3 text-xs text-text-secondary">
                          Human review required: AI priority triage suggestions are never proof of
                          wrongdoing and never trigger automated enforcement.
                        </p>
                        {selectedReport.description ? (
                          <p className="text-sm">{selectedReport.description}</p>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                          {(['UNDER_REVIEW', 'NEEDS_MORE_INFORMATION', 'CLOSED'] as const).map(
                            (st) => (
                              <button
                                key={st}
                                type="button"
                                disabled={busy}
                                onClick={() => void updateReportStatus(selectedReport.id, st)}
                                className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-xs font-medium"
                              >
                                Mark {formatAdminLabel(st)}
                              </button>
                            ),
                          )}
                        </div>
                        <form onSubmit={addReportNote} className="flex gap-2">
                          <input
                            type="text"
                            value={noteInput}
                            onChange={(e) => setNoteInput(e.target.value)}
                            placeholder="Add private internal moderation note"
                            className="min-h-[44px] flex-1 rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                          />
                          <button
                            type="submit"
                            disabled={busy}
                            className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-primary px-4 text-sm font-medium"
                          >
                            Add note
                          </button>
                        </form>
                        <form
                          onSubmit={applyReportAction}
                          className="flex flex-col gap-2 rounded-xl border border-border-subtle p-3"
                        >
                          <h3 className="text-xs font-semibold">Apply moderation decision</h3>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              aria-label="Action type"
                              value={actionType}
                              onChange={(e) =>
                                setActionType(e.target.value as ModerationActionType)
                              }
                              className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                            >
                              {(
                                [
                                  'WARNING',
                                  'ACCOUNT_RESTRICTION',
                                  'TEMPORARY_SUSPENSION',
                                  'PERMANENT_SUSPENSION',
                                  'REPORT_DISMISSED',
                                  'NO_ACTION',
                                ] as const
                              ).map((a) => (
                                <option key={a} value={a}>
                                  {formatAdminLabel(a)}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={actionReason}
                              onChange={(e) => setActionReason(e.target.value)}
                              placeholder="Reason category"
                              className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                            />
                          </div>
                          <textarea
                            rows={2}
                            required
                            minLength={10}
                            value={actionExplanation}
                            onChange={(e) => setActionExplanation(e.target.value)}
                            placeholder="User-facing explanation (min 10 chars)"
                            className="rounded-xl border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
                          />
                          <button
                            type="submit"
                            disabled={busy}
                            className="min-h-[44px] self-start rounded-xl bg-accent-violet-dark px-4 text-sm font-medium text-white"
                          >
                            Apply decision
                          </button>
                        </form>
                      </div>
                    ) : null}
                  </div>
                )}

                {section === 'verification' && (
                  <div className="flex flex-col gap-4">
                    <div className="rounded-2xl border border-[#F0DEC0] bg-[#FEF9EE] p-4 text-xs text-[#8A5A12]">
                      <strong>Fail-closed trust boundary:</strong> No external identity/age
                      verification provider is currently configured. Staff reviewers cannot
                      manufacture a <code>VERIFIED</code> result without valid cryptographic
                      provider attestation.
                    </div>
                    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border-subtle bg-bg-primary p-4">
                      <label htmlFor="verif-reject-reason" className="text-xs text-text-secondary">
                        Rejection reason:
                      </label>
                      <select
                        id="verif-reject-reason"
                        value={verifRejectReason}
                        onChange={(e) =>
                          setVerifRejectReason(e.target.value as VerificationRejectionReason)
                        }
                        className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-3 text-xs"
                      >
                        {VERIFICATION_REJECTION_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {formatAdminLabel(r)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-bg-primary">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead className="border-b border-border-subtle bg-bg-secondary text-xs text-text-secondary">
                          <tr>
                            <th className="px-4 py-3 font-medium">User</th>
                            <th className="px-4 py-3 font-medium">Type</th>
                            <th className="px-4 py-3 font-medium">Status</th>
                            <th className="px-4 py-3 font-medium">Provider evidence</th>
                            <th className="px-4 py-3 font-medium">Review</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {verifications.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-8 text-center text-text-secondary">
                                No verification requests recorded.
                              </td>
                            </tr>
                          ) : (
                            verifications.map((v) => (
                              <tr key={v.id}>
                                <td className="px-4 py-3 font-medium">@{v.userHandle}</td>
                                <td className="px-4 py-3 text-xs">
                                  {formatAdminLabel(v.verificationType)}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-block rounded-full border px-2.5 py-0.5 text-xs ${statusBadgeClass(v.status)}`}
                                  >
                                    {formatAdminLabel(v.status)}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-xs text-text-secondary">
                                  {v.hasProviderEvidence ? 'Verified attestation' : 'None'}
                                </td>
                                <td className="px-4 py-3">
                                  {hasPerm('verification.review') &&
                                  (v.status === 'PENDING' || v.status === 'IN_REVIEW') ? (
                                    <div className="flex flex-wrap gap-1.5">
                                      <button
                                        type="button"
                                        disabled={!v.canApprove || busy}
                                        title={
                                          v.canApprove
                                            ? 'Approve verified provider evidence'
                                            : 'Blocked: valid external provider attestation required'
                                        }
                                        onClick={() => void reviewVerification(v.id, 'VERIFIED')}
                                        className="min-h-[40px] rounded-lg bg-[#176841] px-2.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
                                      >
                                        Approve
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                          void reviewVerification(v.id, 'REQUIRES_RESUBMISSION')
                                        }
                                        className="min-h-[40px] rounded-lg border border-border-subtle bg-bg-secondary px-2.5 text-xs"
                                      >
                                        Resubmit
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void reviewVerification(v.id, 'REJECTED')}
                                        className="min-h-[40px] rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-2.5 text-xs text-[#8F3764]"
                                      >
                                        Reject
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-text-secondary">—</span>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {section === 'appeals' && (
                  <div className="flex flex-col gap-3">
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-4 text-xs text-text-secondary">
                      Independent review enforced: reviewers cannot decide their own appeal or an
                      appeal for an action they originally issued.
                    </div>
                    {appeals.length === 0 ? (
                      <div className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center text-sm text-text-secondary">
                        No moderation appeals in queue.
                      </div>
                    ) : (
                      appeals.map((a) => (
                        <div
                          key={a.id}
                          className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold">
                              @{a.targetHandle} — {formatAdminLabel(a.actionType)}
                            </p>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-xs ${statusBadgeClass(a.appealStatus)}`}
                            >
                              {formatAdminLabel(a.appealStatus)}
                            </span>
                          </div>
                          {a.explanation ? (
                            <p className="text-xs text-text-secondary">{a.explanation}</p>
                          ) : null}
                          {a.appealStatus === 'SUBMITTED' || a.appealStatus === 'UNDER_REVIEW' ? (
                            <div className="flex flex-col gap-2 sm:flex-row">
                              <input
                                type="text"
                                value={appealExplanation[a.id] ?? ''}
                                onChange={(e) =>
                                  setAppealExplanation((prev) => ({
                                    ...prev,
                                    [a.id]: e.target.value,
                                  }))
                                }
                                placeholder="Decision explanation (min 10 chars)"
                                className="min-h-[44px] flex-1 rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void decideAppeal(a.id, 'UPHELD')}
                                className="min-h-[44px] rounded-xl border border-border-subtle bg-bg-secondary px-4 text-xs font-medium"
                              >
                                Uphold
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void decideAppeal(a.id, 'OVERTURNED')}
                                className="min-h-[44px] rounded-xl bg-accent-violet-dark px-4 text-xs font-medium text-white"
                              >
                                Overturn
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs text-text-secondary">
                              Decision note: {a.decisionExplanation ?? '—'}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {section === 'audit' && (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap gap-2 rounded-2xl border border-border-subtle bg-bg-primary p-4">
                      <input
                        type="text"
                        aria-label="Filter audit action"
                        value={auditActionFilter}
                        onChange={(e) => {
                          setAuditActionFilter(e.target.value);
                          setAuditPage(1);
                        }}
                        placeholder="Action filter (e.g. ADMIN_ROLE)"
                        className="min-h-[44px] flex-1 rounded-xl border border-border-subtle bg-bg-secondary px-3 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => void loadSectionData('audit')}
                        className="min-h-[44px] rounded-xl bg-accent-violet-dark px-4 text-sm font-medium text-white"
                      >
                        Filter
                      </button>
                    </div>
                    <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-bg-primary">
                      <table className="w-full min-w-[700px] text-left text-xs">
                        <thead className="border-b border-border-subtle bg-bg-secondary text-text-secondary">
                          <tr>
                            <th className="px-4 py-3 font-medium">Timestamp</th>
                            <th className="px-4 py-3 font-medium">Action</th>
                            <th className="px-4 py-3 font-medium">Actor</th>
                            <th className="px-4 py-3 font-medium">Target</th>
                            <th className="px-4 py-3 font-medium">Outcome</th>
                            <th className="px-4 py-3 font-medium">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {(auditLogs?.items ?? []).length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-text-secondary">
                                No audit events found.
                              </td>
                            </tr>
                          ) : (
                            (auditLogs?.items ?? []).map((ev) => (
                              <tr key={ev.id}>
                                <td className="px-4 py-2.5 whitespace-nowrap text-text-secondary">
                                  {formatIsoDateTime(ev.createdAt)}
                                </td>
                                <td className="px-4 py-2.5 font-mono text-[11px] font-medium">
                                  {ev.action}
                                </td>
                                <td className="px-4 py-2.5 text-text-secondary">
                                  {ev.actorHandle ? `@${ev.actorHandle}` : 'System / Anonymized'}
                                </td>
                                <td className="px-4 py-2.5 text-text-secondary">{ev.targetType}</td>
                                <td className="px-4 py-2.5">{ev.outcome ?? '—'}</td>
                                <td className="px-4 py-2.5 text-text-secondary">
                                  {ev.reason ?? '—'}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {section === 'health' && health ? (
                  <div className="flex flex-col gap-4">
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-base font-semibold">Operational Health Diagnostics</h2>
                        <span
                          className={`rounded-full border px-3 py-1 text-xs font-medium ${statusBadgeClass(health.status)}`}
                        >
                          {formatAdminLabel(health.status)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-text-secondary">
                        Environment: {health.environment} · Node {health.process.nodeVersion} ·
                        Uptime: {health.uptimeSeconds}s · RSS: {health.process.memoryRssMb} MB ·
                        Heap: {health.process.memoryHeapUsedMb} MB
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-2xl border border-border-subtle bg-bg-primary p-4 text-xs">
                        <p className="font-semibold">PostgreSQL</p>
                        <p className="mt-1">Status: {health.dependencies.database.status}</p>
                        <p>Latency: {health.dependencies.database.latencyMs ?? '—'} ms</p>
                        <p>
                          Migrations: {health.dependencies.database.appliedMigrations ?? '—'} /{' '}
                          {health.dependencies.database.expectedMigrations}
                        </p>
                      </div>
                      <div className="rounded-2xl border border-border-subtle bg-bg-primary p-4 text-xs">
                        <p className="font-semibold">Redis</p>
                        <p className="mt-1">Status: {health.dependencies.redis.status}</p>
                        <p>Latency: {health.dependencies.redis.latencyMs ?? '—'} ms</p>
                      </div>
                      <div className="rounded-2xl border border-border-subtle bg-bg-primary p-4 text-xs">
                        <p className="font-semibold">External Monitoring</p>
                        <p className="mt-1">
                          Status: {health.dependencies.externalMonitoring.status}
                        </p>
                        <p>Provider: {health.dependencies.externalMonitoring.provider}</p>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-5">
                      <h3 className="text-sm font-semibold">Feature flags</h3>
                      <div className="mt-3 flex flex-wrap gap-2 text-xs">
                        {Object.entries(health.features).map(([k, v]) => (
                          <span
                            key={k}
                            className={`rounded-full border px-3 py-1 ${
                              v
                                ? 'border-[#C6EBD7] bg-[#F1FBF6] text-[#176841]'
                                : 'border-border-subtle bg-bg-secondary text-text-secondary'
                            }`}
                          >
                            {formatAdminLabel(k.replace(/([A-Z])/g, '_$1'))}:{' '}
                            {v ? 'Enabled' : 'Disabled'}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}

                {section === 'analytics' && analytics ? (
                  <div className="flex flex-col gap-4">
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-4 text-xs text-text-secondary">
                      {analytics.privacyNotice}
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {[
                        ['Accounts', analytics.accounts.total],
                        ['New (7d)', analytics.accounts.registrationsLast7Days],
                        ['New (30d)', analytics.accounts.registrationsLast30Days],
                        [
                          'Active connections',
                          analytics.platformActivity.activeExclusiveConnections,
                        ],
                        ['Active chats', analytics.platformActivity.activeConversations],
                        ['Messages (count)', analytics.platformActivity.messagesTotal],
                        ['Notifications', analytics.platformActivity.notificationsTotal],
                        ['Reports total', analytics.safety.reportsTotal],
                      ].map(([label, val]) => (
                        <div
                          key={String(label)}
                          className="rounded-2xl border border-border-subtle bg-bg-primary p-4"
                        >
                          <p className="text-xs text-text-secondary">{label}</p>
                          <p className="mt-1 text-xl font-semibold">{val}</p>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-5">
                      <h2 className="text-sm font-semibold">Report status distribution</h2>
                      <div className="mt-3 flex flex-col gap-2">
                        {Object.entries(analytics.safety.reportsByStatus).map(([k, v]) => {
                          const max = Math.max(
                            1,
                            ...Object.values(analytics.safety.reportsByStatus),
                          );
                          return (
                            <div key={k} className="flex items-center gap-3 text-xs">
                              <span className="w-40 shrink-0 text-text-secondary">
                                {formatAdminLabel(k)}
                              </span>
                              <div className="h-2.5 flex-1 rounded-full bg-bg-secondary">
                                <div
                                  className="h-2.5 rounded-full bg-accent-violet"
                                  style={{ width: `${computeBarPercent(v, max)}%` }}
                                />
                              </div>
                              <span className="w-8 text-right font-medium">{v}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : null}

                {section === 'settings' && settings ? (
                  <div className="flex flex-col gap-4">
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-5 text-xs">
                      <h2 className="text-sm font-semibold">Runtime security summary</h2>
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <p>Environment: {settings.environment}</p>
                        <p>Secure cookies: {settings.cookieSecureEffective ? 'Enabled' : 'Off'}</p>
                        <p>
                          Session TTL: {settings.sessionTtlDays}d (idle: {settings.sessionIdleDays}
                          d)
                        </p>
                        <p>
                          Chat max length: {settings.chatMaxMessageLength} chars (max sockets:{' '}
                          {settings.chatMaxConnectionsPerUser})
                        </p>
                        <p>Match cooldown: {settings.matchCooldownSeconds}s</p>
                        <p>
                          Audit retention: {settings.auditRetentionPolicy.hotRetentionDays}d hot /{' '}
                          {settings.auditRetentionPolicy.archiveRetentionYears}y archive
                        </p>
                      </div>
                      <p className="mt-3 rounded-lg bg-bg-secondary p-2.5 text-text-secondary">
                        {settings.auditRetentionPolicy.superuserCaveat}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-border-subtle bg-bg-primary p-5">
                      <h2 className="text-sm font-semibold">External provider readiness matrix</h2>
                      <div className="mt-3 flex flex-col gap-2.5">
                        {settings.providers.map((p) => (
                          <div
                            key={p.key}
                            className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border-subtle p-3 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-text-primary">{p.label}</p>
                              <p className="mt-0.5 text-text-secondary">{p.notes}</p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full border px-2.5 py-0.5 font-medium ${statusBadgeClass(p.status)}`}
                            >
                              {formatAdminLabel(p.status)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
