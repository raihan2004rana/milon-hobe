import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { CSRF_HEADER_NAME } from '@milon-hobe/shared';
import { AuthenticatedRequest, IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import { safeEqualHex, sha256Hex } from '../utils/crypto.util';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly allowedOrigin: string;

  constructor(
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.allowedOrigin = config.get<string>('WEB_ORIGIN') ?? 'http://localhost:3000';
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const originHeader = request.headers['origin'];
    if (typeof originHeader === 'string' && originHeader !== this.allowedOrigin) {
      throw new ForbiddenException('Cross-origin request rejected');
    }

    const refererHeader = request.headers['referer'];
    if (!originHeader && typeof refererHeader === 'string') {
      try {
        const refererOrigin = new URL(refererHeader).origin;
        if (refererOrigin !== this.allowedOrigin) {
          throw new ForbiddenException('Cross-origin referer rejected');
        }
      } catch {
        throw new ForbiddenException('Invalid referer header');
      }
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic || !request.auth) {
      return true;
    }

    const csrfHeader = request.headers[CSRF_HEADER_NAME];
    if (typeof csrfHeader !== 'string' || csrfHeader.length < 24 || csrfHeader.length > 256) {
      throw new ForbiddenException('Missing or invalid CSRF token');
    }

    const providedHash = sha256Hex(csrfHeader);
    if (!safeEqualHex(providedHash, request.auth.csrfTokenHash)) {
      throw new ForbiddenException('Missing or invalid CSRF token');
    }

    return true;
  }
}
