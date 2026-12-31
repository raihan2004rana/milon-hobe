'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { ResetPasswordRequestSchema } from '@milon-hobe/shared';
import { AuthShell } from '@/components/auth-shell';
import { ApiClientError, apiRequest } from '@/lib/api-client';

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = ResetPasswordRequestSchema.safeParse({ token, newPassword });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid password.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setMessage(response.message);
      setNewPassword('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  }

  if (message) {
    return (
      <div
        role="status"
        className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary"
      >
        <p>{message}</p>
        <Link
          href="/login"
          className="mt-3 inline-block font-medium text-accent-violet hover:underline"
        >
          Sign in now
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="reset-password" className="text-sm font-medium text-text-primary">
          New password (min. 12 characters)
        </label>
        <input
          id="reset-password"
          type="password"
          autoComplete="new-password"
          required
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
        />
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-accent-pink bg-bg-secondary px-3 py-2 text-sm text-text-primary"
        >
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={submitting || !token}
        className="mt-1 rounded-lg bg-accent-violet-dark px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-60"
      >
        {submitting ? 'Updating...' : 'Update password'}
      </button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell
      title="Reset password"
      subtitle="Choose a new passphrase. All existing sessions will be signed out."
      footer={
        <Link href="/login" className="font-medium text-accent-violet hover:underline">
          Back to sign in
        </Link>
      }
    >
      <Suspense fallback={<p className="text-sm text-text-secondary">Loading...</p>}>
        <ResetPasswordForm />
      </Suspense>
    </AuthShell>
  );
}
