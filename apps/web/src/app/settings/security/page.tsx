'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiClientError, apiRequest } from '@/lib/api-client';

interface SessionRow {
  id: string;
  userAgent: string | null;
  lastActiveAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export default function SecuritySettingsPage() {
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadSessions() {
    try {
      const list = await apiRequest<SessionRow[]>('/users/me/sessions');
      setSessions(list);
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.statusCode === 401
          ? 'Please sign in to manage security settings.'
          : 'Unable to load active sessions.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSessions();
  }, []);

  async function revokeSession(id: string) {
    setError(null);
    setStatus(null);
    try {
      await apiRequest(`/users/me/sessions/${id}`, { method: 'DELETE' });
      setStatus('Session revoked.');
      await loadSessions();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to revoke session.');
    }
  }

  async function logoutAll() {
    setError(null);
    setStatus(null);
    try {
      await apiRequest('/auth/logout-all', { method: 'POST' });
      setSessions([]);
      setStatus('Signed out from all devices.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign out everywhere.');
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    try {
      const res = await apiRequest<{ message: string }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setStatus(res.message);
      await loadSessions();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to change password.');
    }
  }

  async function handleDeactivate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    try {
      const res = await apiRequest<{ message: string }>('/users/me', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      });
      setDeletePassword('');
      setSessions([]);
      setStatus(res.message);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to deactivate account.');
    }
  }

  if (loading) {
    return <p className="text-sm text-text-secondary">Loading security settings...</p>;
  }

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h2
          className="text-xl font-semibold text-text-primary"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Security &amp; Sessions
        </h2>
        <p className="text-sm text-text-secondary">
          Review active devices, rotate your password, or deactivate your account.
        </p>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-accent-pink bg-bg-secondary px-3 py-2 text-sm"
        >
          {error}
        </p>
      ) : null}
      {status ? (
        <p
          role="status"
          className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
        >
          {status}
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-text-primary">Active Sessions</h3>
          <button
            type="button"
            onClick={logoutAll}
            className="text-xs font-medium text-accent-violet hover:underline"
          >
            Sign out all devices
          </button>
        </div>
        <ul className="flex flex-col gap-2">
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-medium text-text-primary">
                  {session.userAgent ?? 'Unknown device'} {session.isCurrent ? '(Current)' : ''}
                </span>
                <span className="text-text-secondary">
                  Last active: {new Date(session.lastActiveAt).toLocaleString()}
                </span>
              </div>
              {!session.isCurrent ? (
                <button
                  type="button"
                  onClick={() => revokeSession(session.id)}
                  className="rounded-md border border-border-subtle bg-bg-primary px-2.5 py-1 font-medium text-text-primary hover:bg-bg-secondary"
                >
                  Revoke
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <form
        onSubmit={handleChangePassword}
        className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4"
        noValidate
      >
        <h3 className="text-sm font-semibold text-text-primary">Change password</h3>
        <input
          type="password"
          placeholder="Current password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm"
        />
        <input
          type="password"
          placeholder="New password (min. 12 characters)"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="w-fit rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white hover:opacity-95"
        >
          Update password
        </button>
      </form>

      <form
        onSubmit={handleDeactivate}
        className="flex flex-col gap-3 rounded-xl border border-accent-pink bg-bg-secondary p-4"
        noValidate
      >
        <h3 className="text-sm font-semibold text-text-primary">Deactivate account</h3>
        <p className="text-xs text-text-secondary">
          Deactivation sets your profile to HIDDEN and revokes all active sessions immediately.
        </p>
        <input
          type="password"
          placeholder="Confirm with current password"
          value={deletePassword}
          onChange={(e) => setDeletePassword(e.target.value)}
          className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="w-fit rounded-lg border border-accent-pink bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary hover:bg-bg-secondary"
        >
          Deactivate account
        </button>
      </form>
    </div>
  );
}
