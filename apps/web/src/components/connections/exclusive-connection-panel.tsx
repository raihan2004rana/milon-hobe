'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EXCLUSIVE_CONNECTION_DISCLAIMER, type ExclusiveConnectionDto } from '@milon-hobe/shared';
import { apiRequest } from '@/lib/api-client';
import {
  describeConnectionError,
  getConnectionStatusMeta,
  parseConnectionBySession,
  parseConnectionDto,
} from './connections-utils';

interface ExclusiveConnectionPanelProps {
  sessionId: string;
}

/**
 * Optional Exclusive Connection invitation/status panel shown strictly inside an
 * ACTIVE matching session on /discover. Requires explicit independent opt-in from
 * both participants; never activates automatically.
 */
export function ExclusiveConnectionPanel({ sessionId }: ExclusiveConnectionPanelProps) {
  const [connection, setConnection] = useState<ExclusiveConnectionDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );
  const activeSessionRef = useRef(sessionId);

  const loadForSession = useCallback(async () => {
    setLoading(true);
    try {
      const raw = await apiRequest<unknown>(
        `/connections/session/${encodeURIComponent(sessionId)}`,
      );
      if (activeSessionRef.current !== sessionId) return;
      const parsed = parseConnectionBySession(raw);
      setConnection(parsed.connection);
    } catch (err) {
      if (activeSessionRef.current !== sessionId) return;
      setFeedback({ kind: 'error', message: describeConnectionError(err) });
    } finally {
      if (activeSessionRef.current === sessionId) {
        setLoading(false);
      }
    }
  }, [sessionId]);

  useEffect(() => {
    activeSessionRef.current = sessionId;
    setConnection(null);
    setConfirmEndOpen(false);
    setFeedback(null);
    void loadForSession();
  }, [sessionId, loadForSession]);

  async function runAction(action: 'invite' | 'accept' | 'decline' | 'cancel' | 'end') {
    if (busyAction !== null) return;
    setBusyAction(action);
    setFeedback(null);

    try {
      let raw: unknown;
      if (action === 'invite') {
        raw = await apiRequest<unknown>('/connections/invitations', {
          method: 'POST',
          body: JSON.stringify({ matchingSessionId: sessionId }),
        });
      } else if (!connection) {
        return;
      } else if (action === 'end') {
        raw = await apiRequest<unknown>(`/connections/${encodeURIComponent(connection.id)}/end`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
      } else {
        raw = await apiRequest<unknown>(
          `/connections/invitations/${encodeURIComponent(connection.id)}/${action}`,
          {
            method: 'POST',
            body: JSON.stringify({}),
          },
        );
      }

      const updated = parseConnectionDto(raw);
      setConnection(updated);
      setConfirmEndOpen(false);
      setFeedback({
        kind: 'success',
        message:
          action === 'invite'
            ? 'Invitation sent. Your connection will only become active if the other person accepts.'
            : action === 'accept'
              ? 'Exclusive Connection is now active.'
              : action === 'decline'
                ? 'Invitation declined.'
                : action === 'cancel'
                  ? 'Invitation cancelled.'
                  : 'Exclusive Connection ended.',
      });
    } catch (err) {
      setFeedback({ kind: 'error', message: describeConnectionError(err) });
      await loadForSession();
    } finally {
      setBusyAction(null);
    }
  }

  const meta = connection ? getConnectionStatusMeta(connection.status, connection.role) : null;

  return (
    <section
      aria-label="Exclusive Connection"
      className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-text-primary">Exclusive Connection</h3>
          <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-text-secondary">
            Voluntarily invite this match to establish a mutual platform connection. Both of you
            must independently opt in, and either person can end it at any time.
          </p>
        </div>
        {meta ? (
          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.toneClass}`}
          >
            {meta.label}
          </span>
        ) : null}
      </div>

      {feedback ? (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-3 py-2 text-xs ${
            feedback.kind === 'error'
              ? 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]'
              : 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
          }`}
        >
          {feedback.message}
        </p>
      ) : null}

      {loading ? (
        <p className="text-xs text-text-secondary">Checking connection status...</p>
      ) : !connection || (connection.status !== 'PENDING' && connection.status !== 'ACTIVE') ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runAction('invite')}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
          >
            {busyAction === 'invite' ? 'Sending invitation...' : 'Invite to Exclusive Connection'}
          </button>
          <span className="text-[11px] text-text-secondary">
            Optional · requires mutual acceptance
          </span>
        </div>
      ) : connection.status === 'PENDING' && connection.role === 'INITIATOR' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] p-3">
          <p className="text-xs text-[#4D36A1]">
            Your invitation is pending. No connection is active unless the other person accepts.
          </p>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runAction('cancel')}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary disabled:opacity-60"
          >
            {busyAction === 'cancel' ? 'Cancelling...' : 'Cancel invitation'}
          </button>
        </div>
      ) : connection.status === 'PENDING' && connection.role === 'RECIPIENT' ? (
        <div className="flex flex-col gap-3 rounded-lg border border-[#DCD4F4] bg-[#F5F2FD] p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-[#4D36A1]">
            You received an optional invitation to establish an Exclusive Connection. You may accept
            or decline without pressure.
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('decline')}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary disabled:opacity-60"
            >
              {busyAction === 'decline' ? 'Declining...' : 'Decline'}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('accept')}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-1.5 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
            >
              {busyAction === 'accept' ? 'Accepting...' : 'Accept'}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border border-[#BCE2CE] bg-[#F1FAF5] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#1E6B47]">
              You have an active Exclusive Connection with @{connection.peer.handle}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/connections/${encodeURIComponent(connection.id)}`}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary"
              >
                View connection
              </Link>
              {!confirmEndOpen ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setConfirmEndOpen(true)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-bg-primary px-3.5 py-1.5 text-xs font-medium text-[#8F3764] hover:bg-[#FDF4F8]"
                >
                  End connection
                </button>
              ) : null}
            </div>
          </div>

          {confirmEndOpen ? (
            <div
              role="alertdialog"
              aria-label="Confirm ending Exclusive Connection"
              className="flex flex-col gap-2 rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-xs text-[#8F3764]">
                Ending this connection takes effect immediately and does not require the other
                person’s approval.
              </p>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setConfirmEndOpen(false)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary"
                >
                  Keep active
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runAction('end')}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                >
                  {busyAction === 'end' ? 'Ending...' : 'Confirm end'}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-text-secondary">
        {EXCLUSIVE_CONNECTION_DISCLAIMER}
      </p>
    </section>
  );
}
