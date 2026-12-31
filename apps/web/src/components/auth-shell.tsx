import Link from 'next/link';
import type { ReactNode } from 'react';
import { BRAND } from '@milon-hobe/shared';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-6 py-12">
      <div className="mb-8 flex flex-col gap-2">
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
          {title}
        </h1>
        <p className="text-sm text-text-secondary">{subtitle}</p>
      </div>

      <section className="rounded-2xl border border-border-subtle bg-bg-primary p-6 sm:p-8">
        {children}
      </section>

      {footer ? <div className="mt-6 text-center text-sm text-text-secondary">{footer}</div> : null}
    </main>
  );
}
