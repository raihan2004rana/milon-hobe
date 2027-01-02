'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  CURRENT_POLICY_VERSIONS,
  GENDER_IDENTITIES,
  SEXUAL_ORIENTATIONS,
  type ProfileVisibility,
} from '@milon-hobe/shared';
import Link from 'next/link';
import { PersonalityConsentPanel } from '@/components/assessment/personality-consent-panel';
import { VisibilitySelector } from '@/components/visibility-selector';
import { ApiClientError, apiRequest } from '@/lib/api-client';

interface ProfileVisibilityData {
  profileVisibility: ProfileVisibility;
  showCountry: boolean;
  showBio: boolean;
  showInterests: boolean;
  onboardingCompletedAt: string | null;
}

interface PrivateAttrsData {
  genderIdentity: string | null;
  sexualOrientation: string | null;
  useGenderForMatching: boolean;
  useOrientationForMatching: boolean;
}

interface ConsentRow {
  consentType: string;
  granted: boolean;
}

function formatLabel(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export default function PrivacySettingsPage() {
  const [visibility, setVisibility] = useState<ProfileVisibility>('HIDDEN');
  const [showCountry, setShowCountry] = useState(true);
  const [showBio, setShowBio] = useState(true);
  const [showInterests, setShowInterests] = useState(true);
  const [showPresenceStatus, setShowPresenceStatus] = useState(true);
  const [onboardingCompleted, setOnboardingCompleted] = useState(false);

  const [genderIdentity, setGenderIdentity] = useState('');
  const [sexualOrientation, setSexualOrientation] = useState('');
  const [useGenderForMatching, setUseGenderForMatching] = useState(false);
  const [useOrientationForMatching, setUseOrientationForMatching] = useState(false);
  const [matchingConsent, setMatchingConsent] = useState(false);

  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<ProfileVisibilityData>('/users/me/profile'),
      apiRequest<PrivateAttrsData>('/users/me/private-attributes'),
      apiRequest<ConsentRow[]>('/users/me/consents'),
      apiRequest<{ showPresenceStatus: boolean }>('/users/me/presence-privacy'),
    ])
      .then(([profile, attrs, consents, presence]) => {
        setVisibility(profile.profileVisibility);
        setShowCountry(profile.showCountry);
        setShowBio(profile.showBio);
        setShowInterests(profile.showInterests);
        setShowPresenceStatus(presence.showPresenceStatus);
        setOnboardingCompleted(Boolean(profile.onboardingCompletedAt));
        setGenderIdentity(attrs.genderIdentity ?? '');
        setSexualOrientation(attrs.sexualOrientation ?? '');
        setUseGenderForMatching(attrs.useGenderForMatching);
        setUseOrientationForMatching(attrs.useOrientationForMatching);
        const latestMatching = consents.find((row) => row.consentType === 'MATCHING_DATA_USE');
        setMatchingConsent(Boolean(latestMatching?.granted));
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError && err.statusCode === 401
            ? 'Please sign in to manage privacy settings.'
            : 'Unable to load privacy settings.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    setSaving(true);

    try {
      await apiRequest('/users/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          consentType: 'MATCHING_DATA_USE',
          policyVersion: CURRENT_POLICY_VERSIONS.MATCHING_DATA_USE,
          granted: matchingConsent,
        }),
      });
      await apiRequest('/users/me/private-attributes', {
        method: 'PATCH',
        body: JSON.stringify({
          genderIdentity: genderIdentity || null,
          sexualOrientation: sexualOrientation || null,
          useGenderForMatching: matchingConsent ? useGenderForMatching : false,
          useOrientationForMatching: matchingConsent ? useOrientationForMatching : false,
        }),
      });
      await apiRequest('/users/me/visibility', {
        method: 'PATCH',
        body: JSON.stringify({
          profileVisibility: onboardingCompleted ? visibility : 'HIDDEN',
          showCountry,
          showBio,
          showInterests,
        }),
      });
      await apiRequest('/users/me/presence-privacy', {
        method: 'PATCH',
        body: JSON.stringify({ showPresenceStatus }),
      });
      setStatus('Privacy controls and consent preferences saved.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save privacy settings.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-text-secondary">Loading privacy controls...</p>;
  }

  return (
    <div className="flex flex-col gap-8">
      <form onSubmit={handleSave} className="flex flex-col gap-6" noValidate>
        <div>
          <h2
            className="text-xl font-semibold text-text-primary"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Privacy &amp; Visibility
          </h2>
          <p className="text-sm text-text-secondary">
            Gender identity and sexual orientation are strictly private and never appear on public
            profiles.
          </p>
        </div>

        <VisibilitySelector
          value={visibility}
          onChange={setVisibility}
          disabled={!onboardingCompleted}
        />
        {!onboardingCompleted ? (
          <p className="text-xs text-text-secondary">
            Your profile remains HIDDEN until you complete onboarding.
          </p>
        ) : null}

        <fieldset className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-secondary p-4 text-sm">
          <legend className="px-1 text-xs font-medium text-text-secondary">
            Public profile field toggles
          </legend>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showCountry}
              onChange={(e) => setShowCountry(e.target.checked)}
            />
            Show country code
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showBio}
              onChange={(e) => setShowBio(e.target.checked)}
            />
            Show bio
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showInterests}
              onChange={(e) => setShowInterests(e.target.checked)}
            />
            Show curated interests
          </label>
        </fieldset>

        <fieldset className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-bg-secondary p-4">
          <legend className="px-1 text-xs font-medium text-text-secondary">
            Private identity attributes (never shown publicly)
          </legend>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
            Gender identity
            <select
              value={genderIdentity}
              onChange={(e) => setGenderIdentity(e.target.value)}
              className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
            >
              <option value="">Prefer to leave blank</option>
              {GENDER_IDENTITIES.map((item) => (
                <option key={item} value={item}>
                  {formatLabel(item)}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
            Sexual orientation (separate optional attribute)
            <select
              value={sexualOrientation}
              onChange={(e) => setSexualOrientation(e.target.value)}
              className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
            >
              <option value="">Prefer to leave blank</option>
              {SEXUAL_ORIENTATIONS.map((item) => (
                <option key={item} value={item}>
                  {formatLabel(item)}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-2 border-t border-border-subtle pt-3 text-sm">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={matchingConsent}
                onChange={(e) => setMatchingConsent(e.target.checked)}
                className="mt-1"
              />
              <span>
                I explicitly consent to optional use of my selected private attributes for future
                matching.
              </span>
            </label>
            <label className="flex items-center gap-2 pl-6 text-text-secondary">
              <input
                type="checkbox"
                disabled={!matchingConsent}
                checked={matchingConsent && useGenderForMatching}
                onChange={(e) => setUseGenderForMatching(e.target.checked)}
              />
              Allow gender identity for future matching
            </label>
            <label className="flex items-center gap-2 pl-6 text-text-secondary">
              <input
                type="checkbox"
                disabled={!matchingConsent}
                checked={matchingConsent && useOrientationForMatching}
                onChange={(e) => setUseOrientationForMatching(e.target.checked)}
              />
              Allow sexual orientation for future matching
            </label>
          </div>
          <label
            htmlFor="privacy-show-presence"
            className="flex min-h-[44px] items-center gap-2 border-t border-border-subtle pt-3 text-text-primary"
          >
            <input
              id="privacy-show-presence"
              name="showPresenceStatus"
              type="checkbox"
              checked={showPresenceStatus}
              onChange={(e) => setShowPresenceStatus(e.target.checked)}
              className="h-4 w-4 accent-[#8064D8]"
            />
            <span>Show online / last-active status to active Exclusive Connections</span>
          </label>
        </fieldset>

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

        <button
          type="submit"
          disabled={saving}
          className="w-fit rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save privacy controls'}
        </button>
      </form>

      <div className="border-t border-border-subtle pt-6 flex flex-col gap-4">
        <PersonalityConsentPanel showAssessmentConsent showAiConsent compact />
        <Link
          href="/assessment"
          className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-4 py-2 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
        >
          Go to Personality Reflection
        </Link>
      </div>
    </div>
  );
}
