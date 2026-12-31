import { hashIpAddress, sanitizeAuditMetadata } from './audit.service';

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
});
