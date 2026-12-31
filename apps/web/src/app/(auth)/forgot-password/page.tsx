'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ForgotPasswordRequestSchema } from '@milon-hobe/shared';
import { AuthShell } from '@/components/auth-shell';
import { ApiClientError, apiRequest } from '@/lib/api-client';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = ForgotPasswordRequestSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await apiRequest<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setMessage(response.message);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to send reset request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Forgot password"
      subtitle="We will send reset instructions if an eligible account matches."
      footer={
        <Link href="/login" className="font-medium text-accent-violet hover:underline">
          Back to sign in
        </Link>
      }
    >
      {message ? (
        <p
          role="status"
          className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary"
        >
          {message}
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="forgot-email" className="text-sm font-medium text-text-primary">
              Email
            </label>
            <input
              id="forgot-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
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
            disabled={submitting}
            className="mt-1 rounded-lg bg-accent-violet-dark px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-60"
          >
            {submitting ? 'Sending...' : 'Send reset instructions'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
