import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { AccountStatus, UserRole } from '@milon-hobe/shared';

export const IS_PUBLIC_KEY = 'mh:isPublic';
export const ROLES_KEY = 'mh:roles';

export interface AuthPrincipal {
  userId: string;
  sessionId: string;
  csrfTokenHash: string;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  roles: UserRole[];
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthPrincipal;
}

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPrincipal => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.auth) {
      throw new Error('CurrentUser decorator used on an unauthenticated route.');
    }
    return request.auth;
  },
);
