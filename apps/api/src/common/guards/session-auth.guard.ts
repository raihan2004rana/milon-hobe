import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { AccountStatus, UserRole } from '@milon-hobe/shared';
import { PrismaService } from '../../database/prisma.service';
import { AuthenticatedRequest, IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import { sha256Hex } from '../utils/crypto.util';

const IDLE_TOUCH_INTERVAL_MS = 15 * 60 * 1000;

@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly cookieName: string;
  private readonly idleTimeoutMs: number;

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.cookieName = config.get<string>('SESSION_COOKIE_NAME') ?? 'mh_session';
    const idleDays = config.get<number>('SESSION_IDLE_DAYS') ?? 7;
    this.idleTimeoutMs = idleDays * 24 * 60 * 60 * 1000;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawToken = this.extractCookieToken(request);
    if (!rawToken) {
      throw new UnauthorizedException('Authentication required');
    }

    const tokenHash = sha256Hex(rawToken);
    const now = new Date();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        csrfTokenHash: true,
        expiresAt: true,
        lastActiveAt: true,
        revokedAt: true,
        user: {
          select: {
            accountStatus: true,
            emailVerifiedAt: true,
            deletedAt: true,
            roleAssignments: {
              where: { revokedAt: null },
              select: { role: true },
            },
          },
        },
      },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      now.getTime() - session.lastActiveAt.getTime() > this.idleTimeoutMs
    ) {
      throw new UnauthorizedException('Session expired or invalid');
    }

    if (
      session.user.deletedAt !== null ||
      session.user.accountStatus === 'SUSPENDED' ||
      session.user.accountStatus === 'DELETED'
    ) {
      throw new UnauthorizedException('Account is not permitted to access this resource');
    }

    request.auth = {
      userId: session.userId,
      sessionId: session.id,
      csrfTokenHash: session.csrfTokenHash,
      accountStatus: session.user.accountStatus as AccountStatus,
      emailVerified: session.user.emailVerifiedAt !== null,
      roles: session.user.roleAssignments.map((assignment) => assignment.role as UserRole),
    };

    if (now.getTime() - session.lastActiveAt.getTime() > IDLE_TOUCH_INTERVAL_MS) {
      void this.prisma.session
        .update({
          where: { id: session.id },
          data: { lastActiveAt: now },
        })
        .catch(() => undefined);
    }

    return true;
  }

  private extractCookieToken(request: AuthenticatedRequest): string | null {
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const token = cookies?.[this.cookieName];
    if (typeof token !== 'string' || token.length < 24 || token.length > 256) {
      return null;
    }
    return token;
  }
}
