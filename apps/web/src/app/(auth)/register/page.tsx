'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { GENDER_IDENTITIES, RegisterRequestSchema, SEXUAL_ORIENTATIONS } from '@milon-hobe/shared';
import { AuthShell } from '@/components/auth-shell';
import { ApiClientError, apiRequest } from '@/lib/api-client';

function formatEnumLabel(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export default function RegisterPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [handle, setHandle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [countryCode, setCountryCode] = useState('BD');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [genderIdentity, setGenderIdentity] = useState('');
  const [sexualOrientation, setSexualOrientation] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacyPolicy, setAcceptPrivacyPolicy] = useState(false);
  const [confirmAge18Plus, setConfirmAge18Plus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = RegisterRequestSchema.safeParse({
      email,
      password,
      handle,
      displayName,
      countryCode,
      preferredLanguage,
      dateOfBirth,
      genderIdentity: genderIdentity ? genderIdentity : null,
      sexualOrientation: sexualOrientation ? sexualOrientation : null,
      acceptTerms,
      acceptPrivacyPolicy,
      confirmAge18Plus,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the highlighted fields.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await apiRequest<{ message: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setConfirmation(response.message);
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to register right now.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Milon Hobe is strictly 18+. Your private details remain private by default."
      footer={
        <p>
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-accent-violet hover:underline">
            Sign in
          </Link>
        </p>
      }
    >
      {confirmation ? (
        <div
          role="status"
          className="rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm text-text-primary"
        >
          <p>{confirmation}</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="reg-display-name" className="text-sm font-medium text-text-primary">
                Display name
              </label>
              <input
                id="reg-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="reg-handle" className="text-sm font-medium text-text-primary">
                Public handle
              </label>
              <input
                id="reg-handle"
                type="text"
                placeholder="your_name_01"
                required
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="reg-email" className="text-sm font-medium text-text-primary">
              Email
            </label>
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="reg-password" className="text-sm font-medium text-text-primary">
              Password (min. 12 characters)
            </label>
            <input
              id="reg-password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5 sm:col-span-1">
              <label htmlFor="reg-country" className="text-sm font-medium text-text-primary">
                Country (ISO)
              </label>
              <input
                id="reg-country"
                type="text"
                maxLength={2}
                required
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              />
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-1">
              <label htmlFor="reg-language" className="text-sm font-medium text-text-primary">
                Language
              </label>
              <input
                id="reg-language"
                type="text"
                placeholder="en"
                required
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              />
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-1">
              <label htmlFor="reg-dob" className="text-sm font-medium text-text-primary">
                Birth date (private)
              </label>
              <input
                id="reg-dob"
                type="date"
                required
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              />
            </div>
          </div>

          <fieldset className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4">
            <legend className="px-1 text-xs font-medium text-text-secondary">
              Optional private attributes (never shown publicly)
            </legend>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="reg-gender" className="text-sm font-medium text-text-primary">
                Gender identity
              </label>
              <select
                id="reg-gender"
                value={genderIdentity}
                onChange={(e) => setGenderIdentity(e.target.value)}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              >
                <option value="">Prefer to leave blank</option>
                {GENDER_IDENTITIES.map((item) => (
                  <option key={item} value={item}>
                    {formatEnumLabel(item)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="reg-orientation" className="text-sm font-medium text-text-primary">
                Sexual orientation (separate optional attribute)
              </label>
              <select
                id="reg-orientation"
                value={sexualOrientation}
                onChange={(e) => setSexualOrientation(e.target.value)}
                className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary"
              >
                <option value="">Prefer to leave blank</option>
                {SEXUAL_ORIENTATIONS.map((item) => (
                  <option key={item} value={item}>
                    {formatEnumLabel(item)}
                  </option>
                ))}
              </select>
            </div>
          </fieldset>

          <div className="flex flex-col gap-2 text-sm text-text-primary">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={confirmAge18Plus}
                onChange={(e) => setConfirmAge18Plus(e.target.checked)}
                className="mt-1"
              />
              <span>I confirm that I am 18 years of age or older.</span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                className="mt-1"
              />
              <span>I accept the Terms of Service.</span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={acceptPrivacyPolicy}
                onChange={(e) => setAcceptPrivacyPolicy(e.target.checked)}
                className="mt-1"
              />
              <span>I accept the Privacy Policy.</span>
            </label>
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
            {submitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
