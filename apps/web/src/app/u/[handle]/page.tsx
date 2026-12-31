'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BRAND, type PublicProfileView } from '@milon-hobe/shared';
import { ApiClientError, apiRequest } from '@/lib/api-client';

export default function PublicProfilePage() {
  const params = useParams<{ handle: string }>();
  const handle = params.handle;
  const [profile, setProfile] = useState<PublicProfileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!handle) {
      return;
    }
    apiRequest<PublicProfileView>(`/profiles/${encodeURIComponent(handle)}`)
      .then((data) => setProfile(data))
      .catch((err) => {
        setError(
          err instanceof ApiClientError && err.statusCode === 404
            ? 'Profile not found or not visible.'
            : 'Unable to load profile.',
        );
      })
      .finally(() => setLoading(false));
  }, [handle]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-6 py-14">
      <Link
        href="/"
        className="w-fit text-sm font-semibold text-accent-violet hover:underline"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        {BRAND.name}
      </Link>

      <section className="rounded-2xl border border-border-subtle bg-bg-primary p-6 sm:p-8">
        {loading ? (
          <p className="text-sm text-text-secondary">Loading profile...</p>
        ) : error || !profile ? (
          <div role="status" className="flex flex-col gap-2">
            <h1 className="text-lg font-semibold text-text-primary">Profile unavailable</h1>
            <p className="text-sm text-text-secondary">{error ?? 'Profile not found.'}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-4">
              <div
                aria-hidden="true"
                className="flex h-12 w-12 items-center justify-center rounded-full border border-border-subtle bg-bg-secondary text-lg font-semibold text-accent-violet"
              >
                {profile.displayName.charAt(0).toUpperCase()}
              </div>
              <div>
                <h1
                  className="text-2xl font-semibold text-text-primary"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {profile.displayName}
                </h1>
                <p className="text-sm text-text-secondary">
                  @{profile.handle}
                  {profile.countryCode ? ` · ${profile.countryCode}` : ''}
                  {` · ${profile.preferredLanguage}`}
                </p>
              </div>
            </div>

            {profile.bio ? (
              <p className="text-sm leading-relaxed text-text-primary">{profile.bio}</p>
            ) : null}

            {profile.interests && profile.interests.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-2">
                {profile.interests.map((interest) => (
                  <span
                    key={interest.slug}
                    className="rounded-full border border-border-subtle bg-bg-secondary px-3 py-1 text-xs font-medium text-text-primary"
                  >
                    {interest.label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </section>
    </main>
  );
}
