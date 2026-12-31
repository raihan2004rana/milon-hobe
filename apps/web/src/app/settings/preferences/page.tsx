'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { CONNECTION_CATEGORIES, type ConnectionCategory } from '@milon-hobe/shared';
import { ApiClientError, apiRequest } from '@/lib/api-client';

interface PreferencesResponse {
  globalDiscovery: boolean;
  preferredCountryCodes: string[];
  preferredLanguageCodes: string[];
  preferredMinAge: number;
  preferredMaxAge: number | null;
  preferredConnectionCategories: ConnectionCategory[];
}

function formatLabel(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export default function PreferencesSettingsPage() {
  const [globalDiscovery, setGlobalDiscovery] = useState(true);
  const [countriesInput, setCountriesInput] = useState('');
  const [languagesInput, setLanguagesInput] = useState('');
  const [minAge, setMinAge] = useState(18);
  const [maxAge, setMaxAge] = useState('');
  const [categories, setCategories] = useState<ConnectionCategory[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiRequest<PreferencesResponse>('/users/me/preferences')
      .then((prefs) => {
        setGlobalDiscovery(prefs.globalDiscovery);
        setCountriesInput(prefs.preferredCountryCodes.join(', '));
        setLanguagesInput(prefs.preferredLanguageCodes.join(', '));
        setMinAge(prefs.preferredMinAge);
        setMaxAge(prefs.preferredMaxAge !== null ? String(prefs.preferredMaxAge) : '');
        setCategories(prefs.preferredConnectionCategories);
      })
      .catch((err) => {
        setError(
          err instanceof ApiClientError && err.statusCode === 401
            ? 'Please sign in to manage preferences.'
            : 'Unable to load preferences.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  function toggleCategory(cat: ConnectionCategory) {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat],
    );
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    setSaving(true);

    try {
      const preferredCountryCodes = countriesInput
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      const preferredLanguageCodes = languagesInput
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean);
      await apiRequest('/users/me/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          globalDiscovery,
          preferredCountryCodes,
          preferredLanguageCodes,
          preferredMinAge: Number(minAge),
          preferredMaxAge: maxAge.trim() ? Number(maxAge) : null,
          preferredConnectionCategories: categories,
        }),
      });
      setStatus('Connection preferences saved privately.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-text-secondary">Loading preferences...</p>;
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-6" noValidate>
      <div>
        <h2
          className="text-xl font-semibold text-text-primary"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Connection Preferences
        </h2>
        <p className="text-sm text-text-secondary">
          These preferences remain private and will guide future discovery once matching launches.
        </p>
      </div>

      <label className="flex items-center gap-2 text-sm text-text-primary">
        <input
          type="checkbox"
          checked={globalDiscovery}
          onChange={(e) => setGlobalDiscovery(e.target.checked)}
        />
        <span>Open to global discovery worldwide</span>
      </label>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
          Preferred countries (comma-separated ISO codes)
          <input
            type="text"
            placeholder="BD, GB, JP"
            value={countriesInput}
            onChange={(e) => setCountriesInput(e.target.value)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
          Preferred languages (comma-separated tags)
          <input
            type="text"
            placeholder="en, bn"
            value={languagesInput}
            onChange={(e) => setLanguagesInput(e.target.value)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
          Minimum preferred age (18+)
          <input
            type="number"
            min={18}
            max={120}
            value={minAge}
            onChange={(e) => setMinAge(Number(e.target.value))}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-text-primary">
          Maximum preferred age (optional)
          <input
            type="number"
            min={18}
            max={120}
            placeholder="No upper limit"
            value={maxAge}
            onChange={(e) => setMaxAge(e.target.value)}
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium text-text-primary">Connection categories</legend>
        <div className="flex flex-wrap gap-2">
          {CONNECTION_CATEGORIES.map((category) => {
            const active = categories.includes(category);
            return (
              <button
                key={category}
                type="button"
                aria-pressed={active}
                onClick={() => toggleCategory(category)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent-violet-dark bg-accent-violet-dark text-white'
                    : 'border-border-subtle bg-bg-primary text-text-primary hover:bg-bg-secondary'
                }`}
              >
                {formatLabel(category)}
              </button>
            );
          })}
        </div>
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
        {saving ? 'Saving...' : 'Save preferences'}
      </button>
    </form>
  );
}
