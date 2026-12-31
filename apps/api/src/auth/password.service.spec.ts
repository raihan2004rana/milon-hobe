import { BadRequestException } from '@nestjs/common';
import { PasswordService } from './password.service';

describe('PasswordService (Argon2id)', () => {
  const service = new PasswordService();

  it('hashes with Argon2id and verifies matching/non-matching passwords', async () => {
    const hash = await service.hashPassword('a strong unique passphrase 2026');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await service.verifyPassword(hash, 'a strong unique passphrase 2026')).toBe(true);
    expect(await service.verifyPassword(hash, 'wrong passphrase 2026')).toBe(false);
  });

  it('rejects common passwords and passwords containing email username', () => {
    expect(() => service.assertPasswordPolicy('password1234', 'alice@example.com')).toThrow(
      BadRequestException,
    );
    expect(() => service.assertPasswordPolicy('superalicepass!', 'alice@example.com')).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.assertPasswordPolicy('quiet harbor lantern 42', 'alice@example.com'),
    ).not.toThrow();
  });
});
