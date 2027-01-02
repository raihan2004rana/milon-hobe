'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BRAND, isStaffRole, type AuthSummaryResponse } from '@milon-hobe/shared';
import { buildDiscoverNavItems, getPeerInitials } from './matching-utils';

interface DiscoverHeaderProps {
  user: AuthSummaryResponse | null;
  signingOut: boolean;
  onSignOut: () => void;
  activePath?: string;
}

export function DiscoverHeader({
  user,
  signingOut,
  onSignOut,
  activePath = '/discover',
}: DiscoverHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const mobileToggleRef = useRef<HTMLButtonElement | null>(null);

  const navItems = buildDiscoverNavItems(user?.handle);

  useEffect(() => {
    if (!mobileNavOpen) {
      return;
    }
    function handleMobileEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        mobileToggleRef.current?.focus();
      }
    }
    document.addEventListener('keydown', handleMobileEscape);
    return () => document.removeEventListener('keydown', handleMobileEscape);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    function handleOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-20 border-b border-border-subtle bg-bg-primary/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex min-h-[44px] items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E7E1F8] bg-[#F5F2FD] text-accent-violet"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="9" cy="12" r="5" />
                <circle cx="15" cy="12" r="5" stroke="#F3A9CB" />
              </svg>
            </span>
            <span className="flex flex-col">
              <span
                className="text-sm font-semibold leading-tight text-text-primary sm:text-base"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {BRAND.name}
              </span>
              <span className="hidden whitespace-nowrap text-[11px] text-text-secondary sm:block">
                {BRAND.tagline}
              </span>
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => {
              const isActive = item.href === activePath;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#F5F2FD] text-[#5B41B4]'
                      : 'text-text-secondary hover:bg-bg-secondary hover:text-text-primary'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {user ? (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                aria-label={menuOpen ? 'Close account menu' : 'Open account menu'}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((prev) => !prev)}
                className="flex min-h-[44px] items-center gap-2.5 rounded-full border border-border-subtle bg-bg-primary py-1 pl-1.5 pr-3 text-sm transition-colors hover:bg-bg-secondary"
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[#F5F2FD] text-xs font-semibold text-accent-violet"
                >
                  {getPeerInitials(user.displayName)}
                </span>
                <span className="hidden max-w-[130px] truncate text-xs font-medium text-text-primary sm:inline">
                  {user.displayName}
                </span>
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="text-text-secondary"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  aria-label="Account menu"
                  className="absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border border-border-subtle bg-bg-primary p-1.5 shadow-[0_8px_24px_rgba(36,35,51,0.08)]"
                >
                  <div className="border-b border-border-subtle px-3 py-2">
                    <p className="truncate text-sm font-medium text-text-primary">
                      {user.displayName}
                    </p>
                    <p className="truncate text-xs text-text-secondary">@{user.handle}</p>
                  </div>
                  <div className="flex flex-col py-1">
                    {user.handle ? (
                      <Link
                        role="menuitem"
                        href={`/u/${encodeURIComponent(user.handle)}`}
                        onClick={() => setMenuOpen(false)}
                        className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                      >
                        Public profile
                      </Link>
                    ) : null}
                    <Link
                      role="menuitem"
                      href="/settings/profile"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Profile settings
                    </Link>
                    <Link
                      role="menuitem"
                      href="/settings/preferences"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Matching preferences
                    </Link>
                    <Link
                      role="menuitem"
                      href="/settings/privacy"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Privacy settings
                    </Link>
                    <Link
                      role="menuitem"
                      href="/messages"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Messages
                    </Link>
                    <Link
                      role="menuitem"
                      href="/verification"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Verification Center
                    </Link>
                    <Link
                      role="menuitem"
                      href="/meetings"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Meetings
                    </Link>
                    <Link
                      role="menuitem"
                      href="/safety"
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm text-text-primary hover:bg-bg-secondary"
                    >
                      Safety Center
                    </Link>
                    {isStaffRole(user.roles) ? (
                      <Link
                        role="menuitem"
                        href="/admin"
                        onClick={() => setMenuOpen(false)}
                        className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-medium text-[#5B41B4] hover:bg-[#F5F2FD]"
                      >
                        Admin Console
                      </Link>
                    ) : null}
                  </div>
                  <div className="border-t border-border-subtle pt-1">
                    <button
                      role="menuitem"
                      type="button"
                      disabled={signingOut}
                      onClick={() => {
                        setMenuOpen(false);
                        onSignOut();
                      }}
                      className="flex min-h-[44px] w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium text-[#8F3764] hover:bg-[#FDF4F8] disabled:opacity-60"
                    >
                      {signingOut ? 'Signing out...' : 'Sign out'}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            ref={mobileToggleRef}
            type="button"
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileNavOpen}
            aria-controls="discover-mobile-nav"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle bg-bg-primary text-text-primary hover:bg-bg-secondary md:hidden"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {mobileNavOpen ? (
                <path d="M18 6L6 18M6 6l12 12" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {mobileNavOpen ? (
        <nav
          id="discover-mobile-nav"
          aria-label="Mobile navigation"
          className="border-t border-border-subtle bg-bg-primary px-4 py-3 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {navItems.map((item) => {
              const isActive = item.href === activePath;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setMobileNavOpen(false)}
                  className={`flex min-h-[44px] items-center rounded-lg px-3 py-2.5 text-sm font-medium ${
                    isActive
                      ? 'bg-[#F5F2FD] text-[#5B41B4]'
                      : 'text-text-secondary hover:bg-bg-secondary hover:text-text-primary'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      ) : null}
    </header>
  );
}
