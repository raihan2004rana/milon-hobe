import Link from 'next/link';
import { BRAND, PLATFORM_MODULES } from '@milon-hobe/shared';

const MODULE_LABELS: Record<(typeof PLATFORM_MODULES)[number], string> = {
  auth: 'Authentication & Accounts',
  survey: 'User Survey & Preferences',
  profiles: 'User Profiles',
  matching: 'Global Random Matching',
  personality: 'Personality Questionnaire',
  chat: 'Real-Time Chat',
  'exclusive-connections': 'Exclusive Connections',
  moderation: 'AI Moderation & Safety',
  verification: 'Identity Verification',
  'meeting-requests': 'Consent-Based Meetings',
  admin: 'Admin Dashboard',
};

const PALETTE_SWATCHES = [
  { name: 'Primary BG', hex: '#FFFFFF' },
  { name: 'Secondary BG', hex: '#F8F8FC' },
  { name: 'Accent Violet', hex: '#8064D8' },
  { name: 'Accent Pink', hex: '#F3A9CB' },
  { name: 'Primary Text', hex: '#242333' },
  { name: 'Border', hex: '#ECECF2' },
] as const;

export default function FoundationPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-10 px-6 py-16">
      <header className="flex flex-col gap-3 border-b border-border-subtle pb-8">
        <div className="inline-flex w-fit items-center gap-2 rounded-full border border-border-subtle bg-bg-secondary px-3 py-1 text-xs font-medium text-text-secondary">
          <span className="inline-block h-2 w-2 rounded-full bg-accent-violet" aria-hidden="true" />
          Phase 03 · Profile &amp; Preferences Foundation
        </div>
        <h1
          className="text-4xl font-semibold tracking-tight text-text-primary sm:text-5xl"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {BRAND.name}
        </h1>
        <p className="text-lg text-text-secondary">{BRAND.tagline}</p>
        <p className="max-w-2xl text-sm leading-relaxed text-text-secondary">
          A global, {BRAND.minimumAge}+ social discovery foundation built with privacy, consent,
          accessibility, and security from day one. Platform modules listed below are planned and
          will be delivered incrementally.
        </p>
        <nav aria-label="Account actions" className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/register"
            className="rounded-lg bg-accent-violet-dark px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-95"
          >
            Create account
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-sm font-medium text-text-primary hover:bg-bg-secondary"
          >
            Sign in
          </Link>
        </nav>
      </header>

      <section aria-labelledby="palette-heading" className="flex flex-col gap-4">
        <h2
          id="palette-heading"
          className="text-lg font-semibold text-text-primary"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Light Theme Design Tokens
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
          {PALETTE_SWATCHES.map((swatch) => (
            <div
              key={swatch.hex}
              className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-primary p-3"
            >
              <div
                className="h-10 w-full rounded-lg border border-border-subtle"
                style={{ backgroundColor: swatch.hex }}
                aria-hidden="true"
              />
              <div className="flex flex-col">
                <span className="text-xs font-medium text-text-primary">{swatch.name}</span>
                <span className="font-mono text-xs text-text-secondary">{swatch.hex}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="modules-heading" className="flex flex-col gap-4">
        <h2
          id="modules-heading"
          className="text-lg font-semibold text-text-primary"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Planned Platform Modules
        </h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {PLATFORM_MODULES.map((moduleKey) => (
            <li
              key={moduleKey}
              className="flex items-center justify-between rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3"
            >
              <span className="text-sm font-medium text-text-primary">
                {MODULE_LABELS[moduleKey]}
              </span>
              <span className="rounded-full border border-border-subtle bg-bg-primary px-2.5 py-0.5 text-xs text-text-secondary">
                {moduleKey === 'auth'
                  ? 'Phase 02'
                  : moduleKey === 'profiles' || moduleKey === 'survey'
                    ? 'Phase 03'
                    : 'Planned'}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <footer className="mt-auto border-t border-border-subtle pt-6 text-xs text-text-secondary">
        <p>{BRAND.matchSublineBn}</p>
      </footer>
    </main>
  );
}
