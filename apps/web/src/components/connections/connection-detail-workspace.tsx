'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { AuthSummaryResponse, ExclusiveConnectionDto } from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describeConnectionError,
  formatConnectionDate,
  getConnectionStatusMeta,
  parseConnectionDto,
} from './connections-utils';

interface ConnectionDetailWorkspaceProps {
  connectionId: string;
}

export function ConnectionDetailWorkspace({ connectionId }: ConnectionDetailWorkspaceProps) {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState<ExclusiveConnectionDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const me = await apiRequest<AuthSummaryResponse>('/auth/me');
      setUser(me);
      setAuthRequired(false);
      const raw = await apiRequest<unknown>(`/connections/${encodeURIComponent(connectionId)}`);
      setConnection(parseConnectionDto(raw));
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else {
        setError(describeConnectionError(err));
      }
    } finally {
      setLoading(false);
    }
  }, [connectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(action: 'accept' | 'decline' | 'cancel' | 'end') {
    if (!connection || busyAction !== null) return;
    setBusyAction(action);
    setError(null);
    try {
      const url =
        action === 'end'
          ? `/connections/${encodeURIComponent(connection.id)}/end`
          : `/connections/invitations/${encodeURIComponent(connection.id)}/${action}`;
      const raw = await apiRequest<unknown>(url, { method: 'POST', body: JSON.stringify({}) });
      setConnection(parseConnectionDto(raw));
      setConfirmEndOpen(false);
    } catch (err) {
      setError(describeConnectionError(err));
      await load();
    } finally {
      setBusyAction(null);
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
      setConnection(null);
      setSigningOut(false);
    }
  }

  const meta = connection ? getConnectionStatusMeta(connection.status, connection.role) : null;

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/connections"
      />

      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <Link
          href="/connections"
          className="inline-flex min-h-[44px] w-fit items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary"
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
          Back to connections
        </Link>

        {loading ? (
          <div
            className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center"
            role="status"
          >
            <p className="text-sm text-text-secondary">Loading connection details...</p>
          </div>
        ) : authRequired ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h1 className="text-xl font-semibold text-text-primary">Sign in required</h1>
            <Link
              href={`/login?next=${encodeURIComponent(`/connections/${connectionId}`)}`}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white"
            >
              Sign in
            </Link>
          </section>
        ) : error && !connection ? (
          <section className="rounded-2xl border border-[#F2C8DC] bg-[#FDF4F8] p-6 text-center">
            <p className="text-sm text-[#8F3764]">{error}</p>
          </section>
        ) : connection && meta ? (
          <section className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h1
                  className="text-2xl font-semibold text-text-primary"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {connection.peer.displayName}
                </h1>
                <p className="text-sm text-text-secondary">@{connection.peer.handle}</p>
              </div>
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${meta.toneClass}`}
              >
                {meta.label}
              </span>
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-3 py-2 text-xs text-[#8F3764]"
              >
                {error}
              </p>
            ) : null}

            <dl className="grid gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-text-secondary">Preferred language</dt>
                <dd className="mt-0.5 font-medium text-text-primary">
                  {connection.peer.preferredLanguage}
                </dd>
              </div>
              {connection.peer.countryCode ? (
                <div>
                  <dt className="text-text-secondary">Country</dt>
                  <dd className="mt-0.5 font-medium text-text-primary">
                    {connection.peer.countryCode}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="text-text-secondary">Invitation created</dt>
                <dd className="mt-0.5 font-medium text-text-primary">
                  {formatConnectionDate(connection.createdAt)}
                </dd>
              </div>
              {connection.activatedAt ? (
                <div>
                  <dt className="text-text-secondary">Activated</dt>
                  <dd className="mt-0.5 font-medium text-text-primary">
                    {formatConnectionDate(connection.activatedAt)}
                  </dd>
                </div>
              ) : null}
              {connection.endedAt ? (
                <div>
                  <dt className="text-text-secondary">Ended</dt>
                  <dd className="mt-0.5 font-medium text-text-primary">
                    {formatConnectionDate(connection.endedAt)}
                  </dd>
                </div>
              ) : null}
            </dl>

            {connection.peer.bio ? (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                  Bio
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-text-primary">
                  {connection.peer.bio}
                </p>
              </div>
            ) : null}

            {connection.status === 'ACTIVE' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E7E1F8] bg-[#F5F2FD] px-4 py-3 text-xs text-[#4D36A1]">
                <span>
                  Private one-to-one messaging is available for this active Exclusive Connection.
                  (Messages are not end-to-end encrypted.)
                </span>
                <Link
                  href={`/messages?connection=${encodeURIComponent(connection.id)}`}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg bg-accent-violet-dark px-4 text-xs font-medium text-white hover:opacity-95"
                >
                  Open Messages
                </Link>
              </div>
            ) : (
              <p className="rounded-xl border border-[#E7E1F8] bg-[#F5F2FD] px-4 py-3 text-xs leading-relaxed text-[#4D36A1]">
                Private messaging is only available while an Exclusive Connection is active.
              </p>
            )}

            {connection.status === 'PENDING' && connection.role === 'RECIPIENT' ? (
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runAction('decline')}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-5 py-2.5 text-sm font-medium text-text-primary hover:bg-bg-secondary"
                >
                  Decline
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runAction('accept')}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
                >
                  Accept invitation
                </button>
              </div>
            ) : null}

            {connection.status === 'PENDING' && connection.role === 'INITIATOR' ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runAction('cancel')}
                className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-5 py-2.5 text-sm font-medium text-text-primary hover:bg-[#FDF4F8]"
              >
                Cancel invitation
              </button>
            ) : null}

            {connection.status === 'ACTIVE' ? (
              confirmEndOpen ? (
                <div
                  role="alertdialog"
                  aria-label="Confirm ending Exclusive Connection"
                  className="flex flex-col gap-3 rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-xs text-[#8F3764]">
                    Ending this connection is immediate and does not require the other person’s
                    approval.
                  </p>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => setConfirmEndOpen(false)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-2 text-xs font-medium text-text-primary"
                    >
                      Keep active
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('end')}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3.5 py-2 text-xs font-medium text-white"
                    >
                      Confirm end
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmEndOpen(true)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-bg-primary px-5 py-2.5 text-sm font-medium text-[#8F3764] hover:bg-[#FDF4F8]"
                  >
                    End connection
                  </button>
                </div>
              )
            ) : null}

            <p className="text-[11px] leading-relaxed text-text-secondary">
              {connection.disclaimer}
            </p>
          </section>
        ) : null}
      </main>
    </div>
  );
}
