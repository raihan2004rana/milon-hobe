export interface PostLoginDestination {
  href: string;
  label: string;
  isOnboardingRequired: boolean;
}

const ALLOWED_REDIRECT_PREFIXES = ['/discover', '/onboarding', '/settings', '/u/'];

/**
 * Validates an optional post-login redirect target as a safe same-origin relative path
 * within allowed application routes. Rejects protocol-relative URLs, external origins,
 * javascript/data schemes, backslashes, control characters, and auth page loops.
 */
export function resolveSafeRedirectPath(rawNext: string | null | undefined): string | null {
  if (typeof rawNext !== 'string') {
    return null;
  }
  const trimmed = rawNext.trim();
  if (trimmed.length === 0 || trimmed.length > 200) {
    return null;
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return null;
  }
  if (trimmed.includes('\\') || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'http://localhost');
  } catch {
    return null;
  }
  if (parsed.origin !== 'http://localhost') {
    return null;
  }

  const pathname = parsed.pathname;
  if (pathname === '/login' || pathname === '/register') {
    return null;
  }
  const allowed = ALLOWED_REDIRECT_PREFIXES.some(
    (prefix) =>
      pathname === prefix ||
      pathname.startsWith(`${prefix}/`) ||
      (prefix.endsWith('/') && pathname.startsWith(prefix)),
  );
  if (!allowed) {
    return null;
  }

  return `${pathname}${parsed.search}${parsed.hash}`;
}

/**
 * Computes the safe post-login primary destination while strictly enforcing onboarding.
 * Users with incomplete onboarding can never bypass /onboarding via a redirect parameter.
 */
export function resolvePostLoginDestination(
  onboardingCompleted: boolean,
  rawNext?: string | null,
): PostLoginDestination {
  if (!onboardingCompleted) {
    return {
      href: '/onboarding',
      label: 'Continue onboarding',
      isOnboardingRequired: true,
    };
  }

  const safeNext = resolveSafeRedirectPath(rawNext);
  if (safeNext && !safeNext.startsWith('/onboarding')) {
    return {
      href: safeNext,
      label: safeNext.startsWith('/discover') ? 'Go to Discover' : 'Continue',
      isOnboardingRequired: false,
    };
  }

  return {
    href: '/discover',
    label: 'Go to Discover',
    isOnboardingRequired: false,
  };
}
