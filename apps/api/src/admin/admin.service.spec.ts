import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuthPrincipal } from '../common/decorators/auth.decorators';
import { AdminService, maskEmailForAdmin } from './admin.service';

describe('AdminService (unit)', () => {
  const superAdmin: AuthPrincipal = {
    userId: '11111111-1111-4111-8111-111111111111',
    sessionId: 'sess-1',
    csrfTokenHash: 'hash',
    accountStatus: 'ACTIVE',
    emailVerified: true,
    roles: ['SUPER_ADMIN'],
  };

  const moderator: AuthPrincipal = {
    ...superAdmin,
    userId: '22222222-2222-4222-8222-222222222222',
    roles: ['MODERATOR'],
  };

  const admin: AuthPrincipal = {
    ...superAdmin,
    userId: '33333333-3333-4333-8333-333333333333',
    roles: ['ADMIN'],
  };

  const mockConfig = {
    get: jest.fn((key: string) => {
      if (key === 'NODE_ENV') return 'test';
      if (key === 'IDENTITY_VERIFICATION_PROVIDER') return 'none';
      if (key === 'AI_PROVIDER') return 'none';
      return undefined;
    }),
  } as unknown as ConfigService;

  const mockAudit = {
    record: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('masks user emails cleanly for administrative lists', () => {
    expect(maskEmailForAdmin('amina@example.com')).toBe('am***@example.com');
    expect(maskEmailForAdmin('a@example.com')).toBe('a***@example.com');
    expect(maskEmailForAdmin('invalid')).toBe('***');
  });

  it('forbids moderators from reading users, audit logs, analytics, health, and settings', async () => {
    const prisma = {} as never;
    const redis = {} as never;
    const svc = new AdminService(prisma, redis, mockAudit as never, mockConfig);

    await expect(svc.listUsers(moderator, { page: 1, limit: 20 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.listAuditLogs(moderator, { page: 1, limit: 20 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.getAnalytics(moderator)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.getSystemHealth(moderator)).rejects.toBeInstanceOf(ForbiddenException);
    expect(() => svc.getSettings(moderator)).toThrow(ForbiddenException);
  });

  it('forbids ADMIN from granting or revoking roles and forbids self-role grants', async () => {
    const prisma = {} as never;
    const redis = {} as never;
    const svc = new AdminService(prisma, redis, mockAudit as never, mockConfig);

    await expect(
      svc.grantRole(admin, '44444444-4444-4444-8444-444444444444', {
        role: 'MODERATOR',
        reason: 'Trying to escalate without SUPER_ADMIN.',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      svc.grantRole(superAdmin, superAdmin.userId, {
        role: 'ADMIN',
        reason: 'Self-grant attempt must be blocked.',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      svc.revokeRole(superAdmin, superAdmin.userId, 'SUPER_ADMIN', {
        reason: 'Self-demotion must be blocked.',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks revoking the last active SUPER_ADMIN role', async () => {
    const tx = {
      userRoleAssignment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'assign-1' }),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const svc = new AdminService(prisma as never, {} as never, mockAudit as never, mockConfig);

    await expect(
      svc.revokeRole(superAdmin, '44444444-4444-4444-8444-444444444444', 'SUPER_ADMIN', {
        reason: 'Attempt removing last super admin.',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('forbids self-suspension via changeAccountStatus', async () => {
    const svc = new AdminService({} as never, {} as never, mockAudit as never, mockConfig);
    await expect(
      svc.changeAccountStatus(admin, admin.userId, {
        targetStatus: 'SUSPENDED',
        reasonCategory: 'SAFETY_PRECAUTION',
        explanation: 'Self-suspension test attempt.',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('marks admin settings cleanly without exposing secrets', () => {
    const svc = new AdminService({} as never, {} as never, mockAudit as never, mockConfig);
    const settings = svc.getSettings(admin);
    expect(settings.providers.every((p) => p.status !== 'CONFIGURED')).toBe(true);
    expect(JSON.stringify(settings)).not.toContain('IP_HASH_SALT');
    expect(JSON.stringify(settings)).not.toContain('DATABASE_URL');
    expect(JSON.stringify(settings)).not.toContain('WEBHOOK_SECRET');
  });
});
