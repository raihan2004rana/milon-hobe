import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

// Numeric literal 2 corresponds to Algorithm.Argon2id (avoids TS2748 ambient const enum error under isolatedModules).
const ARGON2ID_ALGORITHM = 2;

const ARGON2_OPTIONS = {
  algorithm: ARGON2ID_ALGORITHM,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
} as const;

const COMMON_PASSWORDS = new Set([
  '123456789012',
  'password1234',
  'password12345',
  'qwerty123456',
  'letmein12345',
  'welcome12345',
  'milonhobe123',
  'abcdefghijkl',
  '111111111111',
  '000000000000',
]);

@Injectable()
export class PasswordService implements OnModuleInit {
  private dummyHash: string | null = null;

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hash('milon-hobe-dummy-timing-guard-value', ARGON2_OPTIONS);
  }

  assertPasswordPolicy(password: string, email: string): void {
    const lower = password.toLowerCase();
    if (COMMON_PASSWORDS.has(lower)) {
      throw new BadRequestException('Choose a less common password');
    }

    const localPart = email.split('@')[0]?.toLowerCase();
    if (localPart && localPart.length >= 4 && lower.includes(localPart)) {
      throw new BadRequestException('Password must not contain your email username');
    }
  }

  async hashPassword(password: string): Promise<string> {
    return hash(password, ARGON2_OPTIONS);
  }

  async verifyPassword(passwordHash: string, candidate: string): Promise<boolean> {
    try {
      return await verify(passwordHash, candidate);
    } catch {
      return false;
    }
  }

  async verifyAgainstDummy(candidate: string): Promise<void> {
    if (!this.dummyHash) {
      this.dummyHash = await hash('milon-hobe-dummy-timing-guard-value', ARGON2_OPTIONS);
    }
    await this.verifyPassword(this.dummyHash, candidate);
  }
}
