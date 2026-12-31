import { Injectable } from '@nestjs/common';
import type { AuthTokenType, Prisma } from '@prisma/client';
import { generateOpaqueToken, sha256Hex } from '../common/utils/crypto.util';
import { PrismaService } from '../database/prisma.service';

const TOKEN_TTL_MS: Record<AuthTokenType, number> = {
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000, // 24 hours
  PASSWORD_RESET: 30 * 60 * 1000, // 30 minutes
};

@Injectable()
export class TokenService {
  constructor(private readonly prisma: PrismaService) {}

  async issueToken(
    userId: string,
    type: AuthTokenType,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    const now = new Date();
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(now.getTime() + TOKEN_TTL_MS[type]);

    // Invalidate any prior unconsumed tokens of the same type for this user.
    await client.authToken.updateMany({
      where: { userId, type, consumedAt: null },
      data: { consumedAt: now },
    });

    await client.authToken.create({
      data: {
        userId,
        type,
        tokenHash,
        expiresAt,
      },
    });

    return rawToken;
  }

  /**
   * Atomically consumes a single-use token inside a transaction.
   * Returns the owning userId if valid, or null if invalid/expired/already used.
   */
  async consumeToken(
    rawToken: string,
    type: AuthTokenType,
    tx: Prisma.TransactionClient,
  ): Promise<string | null> {
    const tokenHash = sha256Hex(rawToken);
    const now = new Date();

    const record = await tx.authToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, type: true, expiresAt: true, consumedAt: true },
    });

    if (!record || record.type !== type || record.consumedAt !== null || record.expiresAt <= now) {
      return null;
    }

    const updated = await tx.authToken.updateMany({
      where: {
        id: record.id,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    return updated.count === 1 ? record.userId : null;
  }
}
