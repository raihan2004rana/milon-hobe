'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { ApiClientError, apiRequest } from '@/lib/api-client';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const [status, setStatus] = useState<'pending' | 'success' | 'error'>(
    token ? 'pending' : 'error',
  );
  const [message, setMessage] = useState<string>(
    token ? 'Verifying your email...' : 'Verification token is missing from this link.',
  );

  useEffect(() => {
    if (!token) {
      return;
    }
    let active = true;
    apiRequest<{ message: string }>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then((res) => {
        if (active) {
          setStatus('success');
          setMessage(res.message);
        }
      })
      .catch((err) => {
        if (active) {
          setStatus('error');
          setMessage(
            err instanceof ApiClientError
              ? err.message
              : 'Verification link is invalid or has expired.',
          );
        }
      });

    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div
      role={status === 'error' ? 'alert' : 'status'}
      className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary"
    >
      <p>{message}</p>
      {status === 'success' ? (
        <Link
          href="/login"
          className="mt-3 inline-block font-medium text-accent-violet hover:underline"
        >
          Continue to sign in
        </Link>
      ) : null}
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <AuthShell
      title="Verify your email"
      subtitle="Confirming your Milon Hobe email address."
      footer={
        <Link href="/login" className="font-medium text-accent-violet hover:underline">
          Back to sign in
        </Link>
      }
    >
      <Suspense fallback={<p className="text-sm text-text-secondary">Loading...</p>}>
        <VerifyEmailContent />
      </Suspense>
    </AuthShell>
  );
}
