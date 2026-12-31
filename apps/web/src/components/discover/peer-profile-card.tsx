'use client';

import type { MatchingPeerCard } from '@milon-hobe/shared';
import { getPeerInitials, pickSafePeerCard } from './matching-utils';

interface PeerProfileCardProps {
  peer: MatchingPeerCard;
  subtitle?: string;
}

export function PeerProfileCard({ peer, subtitle }: PeerProfileCardProps) {
  // Defense-in-depth runtime allowlist validation before rendering.
  const safePeer = pickSafePeerCard(peer);
  if (!safePeer) {
    return null;
  }

  const initials = getPeerInitials(safePeer.displayName);

  return (
    <article
      aria-label={`Profile card for ${safePeer.displayName}`}
      className="rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_12px_rgba(36,35,51,0.04)] sm:p-6"
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div
            aria-hidden="true"
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[#E7E1F8] bg-[#F5F2FD] text-xl font-semibold text-accent-violet"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {initials}
          </div>

          <div className="min-w-0 flex-1">
            <h3
              className="truncate text-xl font-semibold tracking-tight text-text-primary sm:text-2xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {safePeer.displayName}
            </h3>
            <p className="mt-0.5 text-sm text-text-secondary">@{safePeer.handle}</p>
            {subtitle ? (
              <p className="mt-1 text-xs font-medium text-[#5B41B4]">{subtitle}</p>
            ) : null}
          </div>
        </div>

        <dl className="flex flex-wrap gap-2 text-xs">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-bg-secondary px-3 py-1.5 text-text-primary">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="text-text-secondary"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
            </svg>
            <dt className="sr-only">Preferred language</dt>
            <dd className="font-medium uppercase">{safePeer.preferredLanguage}</dd>
          </div>

          {safePeer.countryCode ? (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-bg-secondary px-3 py-1.5 text-text-primary">
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="text-text-secondary"
              >
                <path d="M12 21s7-4.5 7-10a7 7 0 1 0-14 0c0 5.5 7 10 7 10Z" />
                <circle cx="12" cy="11" r="2.5" />
              </svg>
              <dt className="sr-only">Country</dt>
              <dd className="font-medium uppercase">{safePeer.countryCode}</dd>
            </div>
          ) : null}
        </dl>

        {safePeer.bio ? (
          <div className="rounded-xl border border-border-subtle bg-bg-secondary p-4">
            <p className="text-sm leading-relaxed text-text-primary">{safePeer.bio}</p>
          </div>
        ) : null}

        {safePeer.interests && safePeer.interests.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-text-secondary">
              Interests
            </span>
            <ul className="flex flex-wrap gap-2" aria-label="Shared interests">
              {safePeer.interests.map((interest) => (
                <li
                  key={interest.slug}
                  className="rounded-full border border-border-subtle bg-bg-secondary px-3 py-1 text-xs font-medium text-text-primary"
                >
                  {interest.label}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </article>
  );
}
