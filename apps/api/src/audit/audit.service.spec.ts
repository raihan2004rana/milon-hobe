import type { ConfigService } from '@nestjs/config';
import { AuditService, hashIpAddress, sanitizeAuditMetadata } from './audit.service';

describe('audit privacy helpers', () => {
  it('hashes IP addresses deterministically with salt and never exposes raw IP', () => {
    const hashed = hashIpAddress('203.0.113.10', 'test-salt-value-1234');
    expect(hashed).toHaveLength(64);
    expect(hashed).not.toContain('203.0.113.10');
    expect(hashIpAddress(null, 'test-salt-value-1234')).toBeNull();
  });

  it('strips sensitive/non-allowlisted metadata keys before persistence', () => {
    const clean = sanitizeAuditMetadata({
      outcome: 'granted',
      consentType: 'TERMS',
      email: 'secret@example.com',
      password: 'do not store',
      dateOfBirth: '1999-01-01',
      sexualOrientation: 'BISEXUAL',
      token: 'raw-token',
    });

    expect(clean).toEqual({
      outcome: 'granted',
      consentType: 'TERMS',
    });
  });

  it('rethrows persistence failures when critical=true and swallows non-critical failures', async () => {
    const config = {
      get: jest.fn().mockReturnValue('test-salt-value-12345678'),
    } as unknown as ConfigService;
    const failingPrisma = {
      auditLog: {
        create: jest.fn().mockRejectedValue(new Error('DB write rejected')),
      },
    };
    const svc = new AuditService(failingPrisma as never, config);

    await expect(
      svc.record({
        action: 'NON_CRITICAL_VIEW',
        targetType: 'User',
      }),
    ).resolves.toBeUndefined();

    await expect(
      svc.record({
        action: 'ADMIN_ROLE_GRANTED',
        targetType: 'UserRoleAssignment',
        critical: true,
      }),
    ).rejects.toThrow('DB write rejected');
  });
});
