'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const NAV_ITEMS = [
  { href: '/settings/profile', label: 'Profile' },
  { href: '/settings/preferences', label: 'Preferences' },
  { href: '/settings/privacy', label: 'Privacy' },
  { href: '/settings/security', label: 'Security' },
  { href: '/settings/meeting-preferences', label: 'Meetings' },
  { href: '/settings/emergency-contacts', label: 'Emergency' },
] as const;

export function SettingsNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Settings sections"
      className="flex gap-2 overflow-x-auto pb-2 md:flex-col md:pb-0"
    >
      {NAV_ITEMS.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors sm:px-3.5 sm:text-sm ${
              active
                ? 'border-accent-violet bg-bg-secondary text-text-primary'
                : 'border-transparent text-text-secondary hover:bg-bg-secondary hover:text-text-primary'
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
