'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  BRAND,
  CONNECTION_CATEGORIES,
  type ConnectionCategory,
  type InterestItem,
  type ProfileVisibility,
} from '@milon-hobe/shared';
import { InterestPicker } from '@/components/interest-picker';
import { VisibilitySelector } from '@/components/visibility-selector';
import { ApiClientError, apiRequest } from '@/lib/api-client';

interface ProfileData {
  handle: string;
  displayName: string;
  countryCode: string;
  preferredLanguage: string;
  bio: string | null;
  profileVisibility: ProfileVisibility;
  onboardingStep: number;
  interests?: InterestItem[];
}

export default function OnboardingPage() {
  const [step, setStep] = useState(1);
  const [displayName, setDisplayName] = useState('');
  const [countryCode, setCountryCode] = useState('BD');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [bio, setBio] = useState('');
  const [catalog, setCatalog] = useState<InterestItem[]>([]);
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [categories, setCategories] = useState<ConnectionCategory[]>([]);
  const [globalDiscovery, setGlobalDiscovery] = useState(true);
  const [visibility, setVisibility] = useState<ProfileVisibility>('HIDDEN');
  const [handle, setHandle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<ProfileData>('/users/me/profile'),
      apiRequest<InterestItem[]>('/interests'),
    ])
      .then(([profile, interests]) => {
        setDisplayName(profile.displayName);
        setHandle(profile.handle);
        setCountryCode(profile.countryCode);
        setPreferredLanguage(profile.preferredLanguage);
        setBio(profile.bio ?? '');
        setVisibility(profile.profileVisibility);
        setCatalog(interests);
        setSelectedInterests((profile.interests ?? []).map((item) => item.slug));
        setStep(
          profile.onboardingStep >= 1 && profile.onboardingStep <= 4 ? profile.onboardingStep : 1,
        );
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError && err.statusCode === 401
            ? 'Please sign in to complete onboarding.'
            : 'Unable to load onboarding data.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  async function saveStepAndAdvance() {
    setError(null);
    setSaving(true);
    try {
      if (step === 1) {
        await apiRequest('/users/me/profile', {
          method: 'PATCH',
          body: JSON.stringify({
            displayName,
            countryCode: countryCode.toUpperCase(),
            preferredLanguage,
            bio: bio.trim() ? bio.trim() : null,
          }),
        });
        await apiRequest('/users/me/onboarding/step', {
          method: 'POST',
          body: JSON.stringify({ step: 2 }),
        });
        setStep(2);
      } else if (step === 2) {
        await apiRequest('/users/me/interests', {
          method: 'PUT',
          body: JSON.stringify({ slugs: selectedInterests }),
        });
        await apiRequest('/users/me/onboarding/step', {
          method: 'POST',
          body: JSON.stringify({ step: 3 }),
        });
        setStep(3);
      } else if (step === 3) {
        await apiRequest('/users/me/preferences', {
          method: 'PATCH',
          body: JSON.stringify({
            globalDiscovery,
            preferredMinAge: 18,
            preferredMaxAge: null,
            preferredConnectionCategories: categories,
          }),
        });
        await apiRequest('/users/me/onboarding/step', {
          method: 'POST',
          body: JSON.stringify({ step: 4 }),
        });
        setStep(4);
      } else if (step === 4) {
        await apiRequest('/users/me/onboarding/complete', {
          method: 'POST',
          body: JSON.stringify({ profileVisibility: visibility }),
        });
        setDone(true);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save this step.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-6 py-12">
      <header className="flex flex-col gap-2">
        <Link
          href="/"
          className="w-fit text-sm font-semibold text-accent-violet hover:underline"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {BRAND.name}
        </Link>
        <h1
          className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Welcome to Milon Hobe
        </h1>
        <p className="text-sm text-text-secondary">
          Step {step} of 4 — your profile stays HIDDEN until you explicitly choose otherwise.
        </p>
        <div
          className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-bg-secondary"
          role="progressbar"
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={4}
        >
          <div
            className="h-full bg-accent-violet transition-all"
            style={{ width: `${(step / 4) * 100}%` }}
          />
        </div>
      </header>

      <section className="rounded-2xl border border-border-subtle bg-bg-primary p-6 sm:p-8">
        {loading ? (
          <p className="text-sm text-text-secondary">Loading onboarding...</p>
        ) : done ? (
          <div role="status" className="flex flex-col gap-4 text-sm text-text-primary">
            <p className="font-medium">Onboarding complete.</p>
            <p className="text-text-secondary">
              Your profile visibility is set to <strong>{visibility}</strong>. You can adjust it at
              any time from Privacy settings.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/settings/profile"
                className="rounded-lg bg-accent-violet-dark px-4 py-2 text-xs font-medium text-white"
              >
                Open Settings
              </Link>
              {handle ? (
                <Link
                  href={`/u/${handle}`}
                  className="rounded-lg border border-border-subtle px-4 py-2 text-xs font-medium text-text-primary"
                >
                  Preview /u/{handle}
                </Link>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {step === 1 ? (
              <div className="flex flex-col gap-4">
                <h2 className="text-lg font-semibold text-text-primary">Basics &amp; Language</h2>
                <label className="flex flex-col gap-1.5 text-sm font-medium">
                  Display name
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="rounded-lg border border-border-subtle px-3 py-2 text-sm font-normal"
                  />
                </label>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 text-sm font-medium">
                    Country (ISO)
                    <input
                      maxLength={2}
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                      className="rounded-lg border border-border-subtle px-3 py-2 text-sm font-normal"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-sm font-medium">
                    Primary language
                    <input
                      value={preferredLanguage}
                      onChange={(e) => setPreferredLanguage(e.target.value)}
                      className="rounded-lg border border-border-subtle px-3 py-2 text-sm font-normal"
                    />
                  </label>
                </div>
                <label className="flex flex-col gap-1.5 text-sm font-medium">
                  Short bio (optional)
                  <textarea
                    rows={3}
                    maxLength={300}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="rounded-lg border border-border-subtle px-3 py-2 text-sm font-normal"
                  />
                </label>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="flex flex-col gap-4">
                <h2 className="text-lg font-semibold text-text-primary">
                  Interests &amp; Hobbies (optional)
                </h2>
                <InterestPicker
                  catalog={catalog}
                  selected={selectedInterests}
                  onChange={setSelectedInterests}
                />
              </div>
            ) : null}

            {step === 3 ? (
              <div className="flex flex-col gap-4">
                <h2 className="text-lg font-semibold text-text-primary">Connection Preferences</h2>
                <label className="flex items-center gap-2 text-sm text-text-primary">
                  <input
                    type="checkbox"
                    checked={globalDiscovery}
                    onChange={(e) => setGlobalDiscovery(e.target.checked)}
                  />
                  Open to meeting people globally
                </label>
                <div className="flex flex-wrap gap-2">
                  {CONNECTION_CATEGORIES.map((cat) => {
                    const active = categories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setCategories((prev) =>
                            prev.includes(cat)
                              ? prev.filter((item) => item !== cat)
                              : [...prev, cat],
                          )
                        }
                        className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                          active
                            ? 'border-accent-violet-dark bg-accent-violet-dark text-white'
                            : 'border-border-subtle bg-bg-primary text-text-primary'
                        }`}
                      >
                        {cat.replaceAll('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {step === 4 ? (
              <div className="flex flex-col gap-4">
                <h2 className="text-lg font-semibold text-text-primary">
                  Choose Profile Visibility
                </h2>
                <p className="text-xs text-text-secondary">
                  Completing onboarding never exposes your profile publicly automatically.
                </p>
                <VisibilitySelector value={visibility} onChange={setVisibility} />
              </div>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-accent-pink bg-bg-secondary px-3 py-2 text-sm"
              >
                {error}
              </p>
            ) : null}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={step === 1 || saving}
                onClick={() => setStep((prev) => Math.max(1, prev - 1))}
                className="rounded-lg border border-border-subtle px-4 py-2 text-xs font-medium text-text-primary disabled:opacity-40"
              >
                Back
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveStepAndAdvance}
                className="rounded-lg bg-accent-violet-dark px-5 py-2 text-xs font-medium text-white hover:opacity-95 disabled:opacity-60"
              >
                {saving ? 'Saving...' : step === 4 ? 'Finish onboarding' : 'Save & continue'}
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
