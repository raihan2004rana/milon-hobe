import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  ChangePasswordRequestSchema,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
  ResendVerificationRequestSchema,
  ResetPasswordRequestSchema,
  VerifyEmailRequestSchema,
  type AuthSummaryResponse,
  type ChangePasswordRequest,
  type ForgotPasswordRequest,
  type LoginRequest,
  type RegisterRequest,
  type ResendVerificationRequest,
  type ResetPasswordRequest,
  type VerifyEmailRequest,
} from '@milon-hobe/shared';
import { CurrentUser, Public, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AuthService, type RequestMetadata } from './auth.service';
import { SessionService } from './session.service';

function extractMeta(req: Request): RequestMetadata {
  const userAgent = req.headers['user-agent'];
  return {
    ipAddress: req.ip,
    userAgent: typeof userAgent === 'string' ? userAgent : undefined,
  };
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionService: SessionService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 15 * 60 * 1000 } })
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  async register(
    @Body(new ZodValidationPipe(RegisterRequestSchema)) body: RegisterRequest,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.register(body, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body(new ZodValidationPipe(VerifyEmailRequestSchema)) body: VerifyEmailRequest,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.verifyEmail(body, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 15 * 60 * 1000 } })
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  async resendVerification(
    @Body(new ZodValidationPipe(ResendVerificationRequestSchema)) body: ResendVerificationRequest,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.resendVerification(body, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(LoginRequestSchema)) body: LoginRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSummaryResponse> {
    const result = await this.authService.login(body, extractMeta(req));
    this.sessionService.attachSessionCookie(
      res,
      result.session.cookieToken,
      result.session.expiresAt,
    );
    this.sessionService.attachCsrfCookie(res, result.session.csrfToken, result.session.expiresAt);
    return result.user;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string }> {
    await this.authService.logout(user, extractMeta(req));
    this.sessionService.clearSessionCookie(res);
    return { message: 'Signed out.' };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  async logoutAll(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string; revoked: number }> {
    const result = await this.authService.logoutAll(user, extractMeta(req));
    this.sessionService.clearSessionCookie(res);
    return { message: 'Signed out from all devices.', revoked: result.revoked };
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 15 * 60 * 1000 } })
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(
    @Body(new ZodValidationPipe(ForgotPasswordRequestSchema)) body: ForgotPasswordRequest,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.forgotPassword(body, extractMeta(req));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 15 * 60 * 1000 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body(new ZodValidationPipe(ResetPasswordRequestSchema)) body: ResetPasswordRequest,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.resetPassword(body, extractMeta(req));
  }

  @Throttle({ default: { limit: 5, ttl: 15 * 60 * 1000 } })
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(ChangePasswordRequestSchema)) body: ChangePasswordRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ message: string; csrfToken: string }> {
    const result = await this.authService.changePassword(user, body, extractMeta(req));
    this.sessionService.attachSessionCookie(
      res,
      result.session.cookieToken,
      result.session.expiresAt,
    );
    this.sessionService.attachCsrfCookie(res, result.session.csrfToken, result.session.expiresAt);
    return { message: result.message, csrfToken: result.session.csrfToken };
  }

  @Get('me')
  async me(@CurrentUser() user: AuthPrincipal): Promise<AuthSummaryResponse> {
    return this.authService.getAuthSummary(user);
  }
}
