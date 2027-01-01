import { describe, expect, it } from 'vitest';
import { resolvePostLoginDestination, resolveSafeRedirectPath } from './safe-redirect';

describe('safe post-login navigation helpers', () => {
  it('accepts safe relative app routes and preserves query/hash', () => {
    expect(resolveSafeRedirectPath('/discover')).toBe('/discover');
    expect(resolveSafeRedirectPath('/connections')).toBe('/connections');
    expect(resolveSafeRedirectPath('/assessment')).toBe('/assessment');
    expect(resolveSafeRedirectPath('/discover#matching-history')).toBe(
      '/discover#matching-history',
    );
    expect(resolveSafeRedirectPath('/settings/preferences')).toBe('/settings/preferences');
    expect(resolveSafeRedirectPath('/u/alice_99')).toBe('/u/alice_99');
  });

  it('rejects open redirects, protocol-relative URLs, schemes, backslashes, and auth loops', () => {
    expect(resolveSafeRedirectPath('https://evil.example/phish')).toBeNull();
    expect(resolveSafeRedirectPath('//evil.example/phish')).toBeNull();
    expect(resolveSafeRedirectPath('/\\evil.example')).toBeNull();
    expect(resolveSafeRedirectPath('javascript:alert(1)')).toBeNull();
    expect(resolveSafeRedirectPath('/login')).toBeNull();
    expect(resolveSafeRedirectPath('/register')).toBeNull();
    expect(resolveSafeRedirectPath('/unknown-route')).toBeNull();
    expect(resolveSafeRedirectPath('/discover\nLocation: evil')).toBeNull();
    expect(resolveSafeRedirectPath('')).toBeNull();
    expect(resolveSafeRedirectPath(null)).toBeNull();
  });

  it('forces incomplete onboarding users to /onboarding regardless of next param', () => {
    expect(resolvePostLoginDestination(false)).toEqual({
      href: '/onboarding',
      label: 'Continue onboarding',
      isOnboardingRequired: true,
    });
    expect(resolvePostLoginDestination(false, '/discover')).toEqual({
      href: '/onboarding',
      label: 'Continue onboarding',
      isOnboardingRequired: true,
    });
  });

  it('routes fully onboarded users to /discover by default or safe requested route', () => {
    expect(resolvePostLoginDestination(true)).toEqual({
      href: '/discover',
      label: 'Go to Discover',
      isOnboardingRequired: false,
    });
    expect(resolvePostLoginDestination(true, '/settings/privacy')).toEqual({
      href: '/settings/privacy',
      label: 'Continue',
      isOnboardingRequired: false,
    });
    expect(resolvePostLoginDestination(true, 'https://evil.example')).toEqual({
      href: '/discover',
      label: 'Go to Discover',
      isOnboardingRequired: false,
    });
    expect(resolvePostLoginDestination(true, '/onboarding')).toEqual({
      href: '/discover',
      label: 'Go to Discover',
      isOnboardingRequired: false,
    });
  });
});
