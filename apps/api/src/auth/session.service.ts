import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Response } from 'express';
import { AuditService, hashIpAddress } from '../audit/audit.service';
import { generateOpaqueToken, sha256Hex } from '../common/utils/crypto.util';
import { PrismaService } from '../database/prisma.service';

export interface CreatedSession {
  sessionId: string;
  cookieToken: string;
  csrfToken: string;
  expiresAt: Date;
}

export interface SessionListItem {
  id: string;
  userAgent: string | null;
  lastActiveAt: Date;
  createdAt: Date;
  expiresAt: Date;
  isCurrent: boolean;
}

@Injectable()
export class SessionService {
  readonly cookieName: string;
  private readonly sessionTtlMs: number;
  private readonly cookieSecure: boolean;
  private readonly ipSalt: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.cookieName = config.get<string>('SESSION_COOKIE_NAME') ?? 'mh_session';
    const ttlDays = config.get<number>('SESSION_TTL_DAYS') ?? 30;
    this.sessionTtlMs = ttlDays * 24 * 60 * 60 * 1000;
    const explicitSecure = config.get<boolean>('COOKIE_SECURE');
    this.cookieSecure =
      explicitSecure !== undefined
        ? explicitSecure
        : config.get<string>('NODE_ENV') === 'production';
    this.ipSalt = config.get<string>('IP_HASH_SALT') ?? 'dev_only_non_secret_ip_salt_change_me';
  }

  async createSession(
    userId: string,
    context: { userAgent?: string; ipAddress?: string },
  ): Promise<CreatedSession> {
    const cookieToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + this.sessionTtlMs);
    const userAgent = context.userAgent ? context.userAgent.slice(0, 256) : null;
    const ipHash = hashIpAddress(context.ipAddress, this.ipSalt);

    const created = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256Hex(cookieToken),
        csrfTokenHash: sha256Hex(csrfToken),
        expiresAt,
        userAgent,
        ipHash,
      },
      select: { id: true },
    });

    return { sessionId: created.id, cookieToken, csrfToken, expiresAt };
  }

  attachSessionCookie(response: Response, cookieToken: string, expiresAt: Date): void {
    response.cookie(this.cookieName, cookieToken, this.buildCookieOptions(expiresAt));
  }

  attachCsrfCookie(response: Response, csrfToken: string, expiresAt: Date): void {
    response.cookie('mh_csrf', csrfToken, {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.cookieSecure,
      path: '/',
      expires: expiresAt,
    });
  }

  clearSessionCookie(response: Response): void {
    response.clearCookie(this.cookieName, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.cookieSecure,
      path: '/',
    });
    response.clearCookie('mh_csrf', {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.cookieSecure,
      path: '/',
    });
  }

  async revokeSession(sessionId: string, userId: string): Promise<void> {
    const result = await this.prisma.session.updateMany({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    if (result.count === 0) {
      throw new NotFoundException('Session not found');
    }
  }

  async revokeAllUserSessions(userId: string, excludeSessionId?: string): Promise<number> {
    const result = await this.prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(excludeSessionId ? { id: { not: excludeSessionId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  async listActiveSessions(userId: string, currentSessionId: string): Promise<SessionListItem[]> {
    const sessions = await this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastActiveAt: 'desc' },
      select: {
        id: true,
        userAgent: true,
        lastActiveAt: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return sessions.map((session) => ({
      ...session,
      isCurrent: session.id === currentSessionId,
    }));
  }

  async rotateSession(
    userId: string,
    oldSessionId: string,
    context: { userAgent?: string; ipAddress?: string },
  ): Promise<CreatedSession> {
    const next = await this.createSession(userId, context);
    await this.prisma.session.updateMany({
      where: { id: oldSessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actorUserId: userId,
      action: 'AUTH_SESSION_ROTATED',
      targetType: 'session',
      targetId: next.sessionId,
      ipAddress: context.ipAddress,
    });
    return next;
  }

  private buildCookieOptions(expiresAt: Date): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.cookieSecure,
      path: '/',
      expires: expiresAt,
    };
  }
}
