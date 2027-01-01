'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { LoginRequestSchema, type AuthSummaryResponse } from '@milon-hobe/shared';
import { AuthShell } from '@/components/auth-shell';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { resolvePostLoginDestination, type PostLoginDestination } from '@/lib/safe-redirect';

interface OnboardingCheckResponse {
  onboardingCompletedAt: string | null;
}

function LoginFormContent() {
  const searchParams = useSearchParams();
  const nextParam = searchParams.get('next');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [signedInUser, setSignedInUser] = useState<AuthSummaryResponse | null>(null);
  const [destination, setDestination] = useState<PostLoginDestination>({
    href: '/onboarding',
    label: 'Continue onboarding',
    isOnboardingRequired: true,
  });
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = LoginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await apiRequest<AuthSummaryResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });

      // Check onboarding state from the authenticated API so incomplete users never bypass onboarding.
      let onboardingCompleted = false;
      try {
        const onboarding = await apiRequest<OnboardingCheckResponse>('/users/me/onboarding');
        onboardingCompleted = onboarding.onboardingCompletedAt !== null;
      } catch {
        onboardingCompleted = false;
      }

      setDestination(resolvePostLoginDestination(onboardingCompleted, nextParam));
      setSignedInUser(user);
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in securely with your Milon Hobe account."
      footer={
        <p>
          New here?{' '}
          <Link href="/register" className="font-medium text-accent-violet hover:underline">
            Create an account
          </Link>
        </p>
      }
    >
      {signedInUser ? (
        <div
          role="status"
          className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary"
        >
          <p className="font-medium">Signed in as @{signedInUser.handle}</p>
          <p className="mt-1 text-text-secondary">
            Your session cookie is active and protected with HttpOnly + CSRF verification.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href={destination.href}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-95"
            >
              {destination.label}
            </Link>
            <Link
              href="/settings/profile"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary hover:bg-bg-secondary"
            >
              Open settings
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="login-email" className="text-sm font-medium text-text-primary">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="login-password" className="text-sm font-medium text-text-primary">
                Password
              </label>
              <Link
                href="/forgot-password"
                className="text-xs font-medium text-accent-violet hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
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
            className="mt-1 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-60"
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell title="Welcome back" subtitle="Sign in securely with your Milon Hobe account.">
          <div className="py-6 text-center text-sm text-text-secondary">
            Loading sign-in form...
          </div>
        </AuthShell>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
