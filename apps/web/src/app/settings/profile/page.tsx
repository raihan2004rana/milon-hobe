'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import {
  LANGUAGE_PROFICIENCIES,
  type InterestItem,
  type LanguageProficiency,
  type UserLanguageItem,
} from '@milon-hobe/shared';
import { InterestPicker } from '@/components/interest-picker';
import { ApiClientError, apiRequest } from '@/lib/api-client';

interface ProfileResponse {
  handle: string;
  displayName: string;
  countryCode: string;
  preferredLanguage: string;
  bio: string | null;
  languages?: UserLanguageItem[];
  interests?: InterestItem[];
}

export default function ProfileSettingsPage() {
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [countryCode, setCountryCode] = useState('BD');
  const [bio, setBio] = useState('');
  const [catalog, setCatalog] = useState<InterestItem[]>([]);
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [languages, setLanguages] = useState<UserLanguageItem[]>([
    { languageCode: 'en', proficiency: 'NATIVE', isPrimary: true },
  ]);
  const [newLangCode, setNewLangCode] = useState('');
  const [newLangProf, setNewLangProf] = useState<LanguageProficiency>('CONVERSATIONAL');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest<ProfileResponse>('/users/me/profile'),
      apiRequest<InterestItem[]>('/interests'),
    ])
      .then(([profile, interestCatalog]) => {
        setDisplayName(profile.displayName);
        setHandle(profile.handle);
        setCountryCode(profile.countryCode);
        setBio(profile.bio ?? '');
        setCatalog(interestCatalog);
        setSelectedInterests((profile.interests ?? []).map((item) => item.slug));
        if (profile.languages && profile.languages.length > 0) {
          setLanguages(profile.languages);
        }
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError && err.statusCode === 401
            ? 'Please sign in to manage your profile.'
            : 'Unable to load profile settings.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  function addLanguage() {
    const code = newLangCode.trim();
    if (!code || languages.some((item) => item.languageCode === code) || languages.length >= 6) {
      return;
    }
    setLanguages([
      ...languages,
      { languageCode: code, proficiency: newLangProf, isPrimary: false },
    ]);
    setNewLangCode('');
  }

  function removeLanguage(code: string) {
    if (languages.length <= 1) {
      return;
    }
    const next = languages.filter((item) => item.languageCode !== code);
    if (!next.some((item) => item.isPrimary) && next[0]) {
      next[0] = { ...next[0], isPrimary: true };
    }
    setLanguages(next);
  }

  function setPrimaryLanguage(code: string) {
    setLanguages(languages.map((item) => ({ ...item, isPrimary: item.languageCode === code })));
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(null);
    setError(null);
    setSaving(true);

    try {
      const primary = languages.find((item) => item.isPrimary)?.languageCode ?? 'en';
      await apiRequest('/users/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          handle,
          countryCode: countryCode.toUpperCase(),
          preferredLanguage: primary,
          bio: bio.trim() ? bio.trim() : null,
        }),
      });
      await apiRequest('/users/me/languages', {
        method: 'PUT',
        body: JSON.stringify({ languages }),
      });
      await apiRequest('/users/me/interests', {
        method: 'PUT',
        body: JSON.stringify({ slugs: selectedInterests }),
      });
      setStatus('Profile, languages, and interests saved.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save profile changes.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-text-secondary">Loading profile...</p>;
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-6" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            className="text-xl font-semibold text-text-primary"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Profile
          </h2>
          <p className="text-sm text-text-secondary">
            Manage only the public-safe details shown when your profile is visible.
          </p>
        </div>
        {handle ? (
          <Link
            href={`/u/${handle}`}
            className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-accent-violet hover:bg-bg-secondary"
          >
            View /u/{handle}
          </Link>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
          Display name
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
          Public handle
          <input
            type="text"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary sm:col-span-1">
          Country (ISO)
          <input
            type="text"
            maxLength={2}
            value={countryCode}
            onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary sm:col-span-2">
          Short bio (max 300 characters)
          <textarea
            rows={3}
            maxLength={300}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>

      <section className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4">
        <h3 className="text-sm font-semibold text-text-primary">Languages</h3>
        <ul className="flex flex-col gap-2">
          {languages.map((item) => (
            <li
              key={item.languageCode}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm"
            >
              <span>
                <strong className="font-medium">{item.languageCode}</strong> · {item.proficiency}
              </span>
              <div className="flex items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5 text-text-secondary">
                  <input
                    type="radio"
                    name="primaryLanguage"
                    checked={item.isPrimary}
                    onChange={() => setPrimaryLanguage(item.languageCode)}
                  />
                  Primary
                </label>
                {languages.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => removeLanguage(item.languageCode)}
                    className="text-text-secondary hover:text-text-primary hover:underline"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2 pt-1">
          <input
            type="text"
            placeholder="Code (e.g., bn, ja)"
            value={newLangCode}
            onChange={(e) => setNewLangCode(e.target.value)}
            className="w-36 rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs"
          />
          <select
            value={newLangProf}
            onChange={(e) => setNewLangProf(e.target.value as LanguageProficiency)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-2 py-1.5 text-xs"
          >
            {LANGUAGE_PROFICIENCIES.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={addLanguage}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary"
          >
            Add language
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4">
        <h3 className="text-sm font-semibold text-text-primary">Interests &amp; Hobbies</h3>
        <InterestPicker
          catalog={catalog}
          selected={selectedInterests}
          onChange={setSelectedInterests}
        />
      </section>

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
        {saving ? 'Saving...' : 'Save profile'}
      </button>
    </form>
  );
}
