import { describe, expect, it } from 'vitest';
import { getPermissionsForRoles, hasAdminPermission, isStaffRole } from '../constants/admin';
import {
  AdminAccountStatusChangeSchema,
  AdminAuditLogQuerySchema,
  AdminGrantRoleSchema,
  AdminUserQuerySchema,
} from './admin';

describe('Phase 10 admin RBAC & schemas', () => {
  it('enforces strict least-privilege permissions for every role', () => {
    expect(isStaffRole(['USER'])).toBe(false);
    expect(getPermissionsForRoles(['USER'])).toEqual([]);
    expect(hasAdminPermission(['USER'], 'admin.overview.read')).toBe(false);

    expect(isStaffRole(['MODERATOR'])).toBe(true);
    expect(hasAdminPermission(['MODERATOR'], 'moderation.act')).toBe(true);
    expect(hasAdminPermission(['MODERATOR'], 'moderation.permanent_suspend')).toBe(false);
    expect(hasAdminPermission(['MODERATOR'], 'audit_logs.read')).toBe(false);
    expect(hasAdminPermission(['MODERATOR'], 'roles.manage')).toBe(false);

    expect(hasAdminPermission(['TRUST_SAFETY_REVIEWER'], 'appeals.review')).toBe(true);
    expect(hasAdminPermission(['TRUST_SAFETY_REVIEWER'], 'verification.review')).toBe(true);
    expect(hasAdminPermission(['TRUST_SAFETY_REVIEWER'], 'users.manage_status')).toBe(false);
    expect(hasAdminPermission(['TRUST_SAFETY_REVIEWER'], 'roles.manage')).toBe(false);

    expect(hasAdminPermission(['ADMIN'], 'audit_logs.read')).toBe(true);
    expect(hasAdminPermission(['ADMIN'], 'users.manage_status')).toBe(true);
    expect(hasAdminPermission(['ADMIN'], 'roles.manage')).toBe(false);

    expect(hasAdminPermission(['SUPER_ADMIN'], 'roles.manage')).toBe(true);
  });

  it('bounds user and audit log pagination strictly and rejects unexpected keys', () => {
    expect(AdminUserQuerySchema.parse({ page: '2', limit: '25' })).toEqual({
      page: 2,
      limit: 25,
    });
    expect(AdminUserQuerySchema.safeParse({ limit: 500 }).success).toBe(false);
    expect(AdminUserQuerySchema.safeParse({ extraField: 'x' }).success).toBe(false);

    expect(AdminAuditLogQuerySchema.safeParse({ action: 'ADMIN_ROLE_GRANTED' }).success).toBe(true);
    expect(AdminAuditLogQuerySchema.safeParse({ action: 'drop table' }).success).toBe(false);
  });

  it('validates account status and role grant payloads strictly', () => {
    expect(
      AdminAccountStatusChangeSchema.safeParse({
        targetStatus: 'SUSPENDED',
        reasonCategory: 'SAFETY_PRECAUTION',
        explanation: 'Temporary suspension pending human Trust & Safety review.',
        durationHours: 24,
      }).success,
    ).toBe(true);

    expect(
      AdminAccountStatusChangeSchema.safeParse({
        targetStatus: 'DELETED',
        reasonCategory: 'SAFETY_PRECAUTION',
        explanation: 'Attempted permanent deletion via status endpoint.',
      }).success,
    ).toBe(false);

    expect(
      AdminGrantRoleSchema.safeParse({
        role: 'USER',
        reason: 'Invalid role grant attempt.',
      }).success,
    ).toBe(false);

    expect(
      AdminGrantRoleSchema.safeParse({
        role: 'MODERATOR',
        reason: 'Approved onboarding to the Trust & Safety moderation team.',
      }).success,
    ).toBe(true);
  });
});
