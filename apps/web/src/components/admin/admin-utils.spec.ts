import { describe, expect, it } from 'vitest';
import { getPermissionsForRoles } from '@milon-hobe/shared';
import {
  computeBarPercent,
  formatAdminLabel,
  getVisibleAdminNav,
  statusBadgeClass,
} from './admin-utils';

describe('admin-utils', () => {
  it('filters navigation strictly by permission set', () => {
    const modNav = getVisibleAdminNav(getPermissionsForRoles(['MODERATOR'])).map((n) => n.id);
    expect(modNav).toEqual(['overview', 'moderation', 'verification']);

    const reviewerNav = getVisibleAdminNav(getPermissionsForRoles(['TRUST_SAFETY_REVIEWER'])).map(
      (n) => n.id,
    );
    expect(reviewerNav).toContain('appeals');
    expect(reviewerNav).not.toContain('audit');
    expect(reviewerNav).not.toContain('users');

    const adminNav = getVisibleAdminNav(getPermissionsForRoles(['ADMIN'])).map((n) => n.id);
    expect(adminNav).toHaveLength(10);
  });

  it('formats labels, status badges, and safe bar percentages', () => {
    expect(formatAdminLabel('TRUST_SAFETY_REVIEWER')).toBe('Trust Safety Reviewer');
    expect(statusBadgeClass('ACTIVE')).toContain('text-[#176841]');
    expect(statusBadgeClass('SUSPENDED')).toContain('text-[#8F3764]');
    expect(statusBadgeClass('PENDING')).toContain('text-[#8A5A12]');
    expect(computeBarPercent(0, 10)).toBe(0);
    expect(computeBarPercent(5, 10)).toBe(50);
    expect(computeBarPercent(1, 100)).toBe(4);
  });
});
