import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import {
  BlockUserRequestSchema,
  HANDLE_REGEX,
  type BlockedUserItem,
  type BlockedUsersResponse,
  type BlockUserRequest,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { BlocksService } from './blocks.service';

const ListBlocksQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
type ListBlocksQuery = z.infer<typeof ListBlocksQuerySchema>;

@Controller('blocks')
export class BlocksController {
  constructor(private readonly blocksService: BlocksService) {}

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async blockUser(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(BlockUserRequestSchema)) body: BlockUserRequest,
    @Req() req: Request,
  ): Promise<BlockedUserItem> {
    return this.blocksService.blockByHandle(user.userId, body.handle, req.ip);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Delete(':handle')
  @HttpCode(HttpStatus.OK)
  async unblockUser(
    @CurrentUser() user: AuthPrincipal,
    @Param('handle') handle: string,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    if (!HANDLE_REGEX.test(handle)) {
      throw new NotFoundException('Block not found');
    }
    return this.blocksService.unblockByHandle(user.userId, handle, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  async listBlocks(
    @CurrentUser() user: AuthPrincipal,
    @Query(new ZodValidationPipe(ListBlocksQuerySchema)) query: ListBlocksQuery,
  ): Promise<BlockedUsersResponse> {
    return this.blocksService.listBlockedUsers(user.userId, query.limit);
  }
}
