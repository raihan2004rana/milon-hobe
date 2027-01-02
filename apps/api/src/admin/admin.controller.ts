import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AdminAccountStatusChangeSchema,
  AdminAuditLogQuerySchema,
  AdminGrantRoleSchema,
  AdminRevokeRoleSchema,
  AdminRoleRevokeParamSchema,
  AdminUserIdParamSchema,
  AdminUserQuerySchema,
  type AccountStatus,
  type AdminAccountStatusChange,
  type AdminAnalyticsResponseDto,
  type AdminAuditLogItemDto,
  type AdminAuditLogQuery,
  type AdminGrantRole,
  type AdminMeResponse,
  type AdminOverviewDto,
  type AdminPaginatedResponse,
  type AdminRevokeRole,
  type AdminRoleRevokeParam,
  type AdminSettingsDto,
  type AdminSystemHealthDto,
  type AdminUserDetailDto,
  type AdminUserIdParam,
  type AdminUserQuery,
  type AdminUserSummaryDto,
  type UserRole,
} from '@milon-hobe/shared';
import { CurrentUser, Roles, type AuthPrincipal } from '../common/decorators/auth.decorators';
import type { RequestWithMeta } from '../common/middleware/request-id.middleware';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AdminService } from './admin.service';

@Controller('admin')
@Roles('MODERATOR', 'TRUST_SAFETY_REVIEWER', 'ADMIN', 'SUPER_ADMIN')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('me')
  async getMe(@CurrentUser() user: AuthPrincipal): Promise<AdminMeResponse> {
    return this.adminService.getMe(user);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('overview')
  async getOverview(@CurrentUser() user: AuthPrincipal): Promise<AdminOverviewDto> {
    return this.adminService.getOverview(user);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Get('users')
  async listUsers(
    @CurrentUser() user: AuthPrincipal,
    @Query(new ZodValidationPipe(AdminUserQuerySchema)) query: AdminUserQuery,
  ): Promise<AdminPaginatedResponse<AdminUserSummaryDto>> {
    return this.adminService.listUsers(user, query);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Get('users/:id')
  async getUserDetail(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AdminUserIdParamSchema)) params: AdminUserIdParam,
    @Req() req: RequestWithMeta,
  ): Promise<AdminUserDetailDto> {
    return this.adminService.getUserDetail(user, params.id, req.ip, req.requestId);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Patch('users/:id/status')
  async changeAccountStatus(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AdminUserIdParamSchema)) params: AdminUserIdParam,
    @Body(new ZodValidationPipe(AdminAccountStatusChangeSchema)) body: AdminAccountStatusChange,
    @Req() req: RequestWithMeta,
  ): Promise<{ userId: string; previousStatus: AccountStatus; accountStatus: AccountStatus }> {
    return this.adminService.changeAccountStatus(user, params.id, body, req.ip, req.requestId);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles('SUPER_ADMIN')
  @Post('users/:id/roles')
  @HttpCode(HttpStatus.CREATED)
  async grantRole(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AdminUserIdParamSchema)) params: AdminUserIdParam,
    @Body(new ZodValidationPipe(AdminGrantRoleSchema)) body: AdminGrantRole,
    @Req() req: RequestWithMeta,
  ): Promise<{ userId: string; role: UserRole; granted: true }> {
    return this.adminService.grantRole(user, params.id, body, req.ip, req.requestId);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles('SUPER_ADMIN')
  @Delete('users/:id/roles/:role')
  @HttpCode(HttpStatus.OK)
  async revokeRole(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(AdminRoleRevokeParamSchema)) params: AdminRoleRevokeParam,
    @Body(new ZodValidationPipe(AdminRevokeRoleSchema)) body: AdminRevokeRole,
    @Req() req: RequestWithMeta,
  ): Promise<{ userId: string; role: UserRole; revoked: true }> {
    return this.adminService.revokeRole(user, params.id, params.role, body, req.ip, req.requestId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Get('audit-logs')
  async listAuditLogs(
    @CurrentUser() user: AuthPrincipal,
    @Query(new ZodValidationPipe(AdminAuditLogQuerySchema)) query: AdminAuditLogQuery,
  ): Promise<AdminPaginatedResponse<AdminAuditLogItemDto>> {
    return this.adminService.listAuditLogs(user, query);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Get('analytics')
  async getAnalytics(@CurrentUser() user: AuthPrincipal): Promise<AdminAnalyticsResponseDto> {
    return this.adminService.getAnalytics(user);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Get('health')
  async getSystemHealth(@CurrentUser() user: AuthPrincipal): Promise<AdminSystemHealthDto> {
    return this.adminService.getSystemHealth(user);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Get('settings')
  getSettings(@CurrentUser() user: AuthPrincipal): AdminSettingsDto {
    return this.adminService.getSettings(user);
  }
}
