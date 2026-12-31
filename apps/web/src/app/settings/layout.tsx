import Link from 'next/link';
import type { ReactNode } from 'react';
import { BRAND } from '@milon-hobe/shared';
import { SettingsNav } from '@/components/settings-nav';

interface SettingsLayoutProps {
  children: ReactNode;
}

export default function SettingsLayout({ children }: SettingsLayoutProps) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-8 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border-subtle pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="text-base font-semibold text-accent-violet hover:underline"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {BRAND.name}
          </Link>
          <span className="text-border-subtle" aria-hidden="true">
            /
          </span>
          <h1
            className="text-lg font-semibold text-text-primary"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Account Settings
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/discover"
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-secondary"
          >
            Discover
          </Link>
          <Link
            href="/onboarding"
            className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-bg-primary"
          >
            Onboarding wizard
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-8 md:grid-cols-[200px_1fr]">
        <aside>
          <SettingsNav />
        </aside>
        <main className="min-w-0 rounded-2xl border border-border-subtle bg-bg-primary p-6 sm:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
