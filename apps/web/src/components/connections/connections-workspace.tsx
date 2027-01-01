'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  EXCLUSIVE_CONNECTION_DISCLAIMER,
  type AuthSummaryResponse,
  type ConnectionListResponse,
  type ExclusiveConnectionDto,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import {
  describeConnectionError,
  formatConnectionDate,
  getConnectionStatusMeta,
  parseConnectionList,
} from './connections-utils';

const EMPTY_LIST: ConnectionListResponse = {
  invitationsIncoming: [],
  invitationsOutgoing: [],
  activeConnections: [],
  pastConnections: [],
};

export function ConnectionsWorkspace() {
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<ConnectionListResponse>(EMPTY_LIST);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmEndId, setConfirmEndId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [signingOut, setSigningOut] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiRequest<AuthSummaryResponse>('/auth/me');
      setUser(me);
      setAuthRequired(false);
      const raw = await apiRequest<unknown>('/connections');
      setList(parseConnectionList(raw));
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else {
        setFeedback({ kind: 'error', message: describeConnectionError(err) });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function performAction(
    connection: ExclusiveConnectionDto,
    action: 'accept' | 'decline' | 'cancel' | 'end',
  ) {
    if (busyId !== null) return;
    setBusyId(connection.id);
    setFeedback(null);

    try {
      const url =
        action === 'end'
          ? `/connections/${encodeURIComponent(connection.id)}/end`
          : `/connections/invitations/${encodeURIComponent(connection.id)}/${action}`;
      await apiRequest(url, { method: 'POST', body: JSON.stringify({}) });
      setConfirmEndId(null);
      await loadData();
      setFeedback({
        kind: 'success',
        message:
          action === 'accept'
            ? `Exclusive Connection with @${connection.peer.handle} is now active.`
            : action === 'decline'
              ? 'Invitation declined.'
              : action === 'cancel'
                ? 'Invitation cancelled.'
                : 'Connection ended immediately.',
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeConnectionError(err) });
      await loadData();
    } finally {
      setBusyId(null);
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
      setList(EMPTY_LIST);
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/connections"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <section className="flex flex-col gap-2">
          <h1
            className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Exclusive Connections
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-text-secondary">
            Manage voluntary, mutual platform connections established from your active matches.
          </p>
        </section>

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
            <p className="text-sm text-text-secondary">Loading your connections...</p>
          </div>
        ) : authRequired ? (
          <section className="flex flex-col items-center gap-4 rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h2 className="text-xl font-semibold text-text-primary">Sign in required</h2>
            <p className="max-w-md text-sm text-text-secondary">
              Your invitations and active connections are private to your authenticated account.
            </p>
            <Link
              href="/login?next=/connections"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
            >
              Sign in
            </Link>
          </section>
        ) : (
          <>
            <p className="rounded-xl border border-border-subtle bg-bg-primary px-4 py-3 text-xs leading-relaxed text-text-secondary">
              {EXCLUSIVE_CONNECTION_DISCLAIMER}
            </p>

            {/* Incoming Invitations */}
            <section
              aria-label="Incoming invitations"
              className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Incoming invitations ({list.invitationsIncoming.length})
              </h2>
              {list.invitationsIncoming.length === 0 ? (
                <p className="text-sm text-text-secondary">No pending invitations right now.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {list.invitationsIncoming.map((item) => (
                    <article
                      key={item.id}
                      className="flex flex-col gap-3 rounded-xl border border-[#DCD4F4] bg-[#F5F2FD] p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-semibold text-text-primary">
                          {item.peer.displayName}{' '}
                          <span className="font-normal text-text-secondary">
                            @{item.peer.handle}
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-text-secondary">
                          Invited {formatConnectionDate(item.createdAt)} · Requires your explicit
                          acceptance.
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void performAction(item, 'decline')}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary hover:bg-bg-secondary disabled:opacity-60"
                        >
                          Decline
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void performAction(item, 'accept')}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
                        >
                          Accept
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* Active Connections */}
            <section
              aria-label="Active connections"
              className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Active connections ({list.activeConnections.length})
              </h2>
              {list.activeConnections.length === 0 ? (
                <div className="flex flex-col gap-2 text-sm text-text-secondary">
                  <p>You do not have any active Exclusive Connections yet.</p>
                  <Link
                    href="/discover"
                    className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-4 py-2 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
                  >
                    Visit Discover
                  </Link>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {list.activeConnections.map((item) => (
                    <article
                      key={item.id}
                      className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-text-primary">
                              {item.peer.displayName}{' '}
                              <span className="font-normal text-text-secondary">
                                @{item.peer.handle}
                              </span>
                            </p>
                            <span className="inline-flex items-center rounded-full border border-[#BCE2CE] bg-[#F1FAF5] px-2 py-0.5 text-[11px] font-semibold text-[#1E6B47]">
                              Active
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-text-secondary">
                            Connected since {formatConnectionDate(item.activatedAt)}
                            {item.peer.countryCode ? ` · ${item.peer.countryCode}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Link
                            href={`/connections/${encodeURIComponent(item.id)}`}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
                          >
                            View details
                          </Link>
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => setConfirmEndId(item.id)}
                            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-bg-primary px-4 py-2 text-xs font-medium text-[#8F3764] hover:bg-[#FDF4F8]"
                          >
                            End connection
                          </button>
                        </div>
                      </div>

                      {confirmEndId === item.id ? (
                        <div
                          role="alertdialog"
                          aria-label={`Confirm ending connection with ${item.peer.displayName}`}
                          className="flex flex-col gap-2 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <p className="text-xs text-[#8F3764]">
                            Ending this connection is immediate and does not require approval from{' '}
                            {item.peer.displayName}.
                          </p>
                          <div className="flex shrink-0 gap-2">
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => setConfirmEndId(null)}
                              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary"
                            >
                              Keep active
                            </button>
                            <button
                              type="button"
                              disabled={busyId !== null}
                              onClick={() => void performAction(item, 'end')}
                              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                            >
                              Confirm end
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* Outgoing Invitations */}
            <section
              aria-label="Sent invitations"
              className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
            >
              <h2
                className="text-lg font-semibold text-text-primary"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Sent invitations ({list.invitationsOutgoing.length})
              </h2>
              {list.invitationsOutgoing.length === 0 ? (
                <p className="text-sm text-text-secondary">No pending outgoing invitations.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {list.invitationsOutgoing.map((item) => (
                    <article
                      key={item.id}
                      className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-semibold text-text-primary">
                          {item.peer.displayName}{' '}
                          <span className="font-normal text-text-secondary">
                            @{item.peer.handle}
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-text-secondary">
                          Pending response · Sent {formatConnectionDate(item.createdAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void performAction(item, 'cancel')}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary hover:bg-[#FDF4F8] disabled:opacity-60"
                      >
                        Cancel invitation
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* Past / Terminal History */}
            {list.pastConnections.length > 0 ? (
              <section
                aria-label="Connection history"
                className="flex flex-col gap-3 rounded-2xl border border-border-subtle bg-bg-primary p-5 sm:p-6"
              >
                <h2
                  className="text-lg font-semibold text-text-primary"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Recent history
                </h2>
                <ul className="flex flex-col gap-2">
                  {list.pastConnections.map((item) => {
                    const meta = getConnectionStatusMeta(item.status, item.role);
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
                      >
                        <span className="font-medium text-text-primary">
                          {item.peer.displayName}{' '}
                          <span className="font-normal text-text-secondary">
                            @{item.peer.handle}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 text-text-secondary">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.toneClass}`}
                          >
                            {meta.label}
                          </span>
                          <span>{formatConnectionDate(item.updatedAt)}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
