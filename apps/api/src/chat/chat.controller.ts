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
import type { Request } from 'express';
import {
  AddReactionRequestSchema,
  ConversationIdParamSchema,
  ConversationMessageParamSchema,
  ConversationReactionParamSchema,
  CreateConversationRequestSchema,
  EditMessageRequestSchema,
  ListConversationsQuerySchema,
  ListMessagesQuerySchema,
  MarkConversationReadRequestSchema,
  ReportConversationRequestSchema,
  SendMessageRequestSchema,
  UpdateConversationPreferencesSchema,
  UpdatePresencePrivacySchema,
  type AddReactionRequest,
  type ConversationIdParam,
  type ConversationMessageParam,
  type ConversationReactionParam,
  type ConversationSummaryDto,
  type CreateConversationRequest,
  type EditMessageRequest,
  type ListConversationsQuery,
  type ListMessagesQuery,
  type MarkConversationReadRequest,
  type MessageDto,
  type MessageReactionSummaryDto,
  type PaginatedMessagesResponse,
  type ReportConversationRequest,
  type SendMessageRequest,
  type UpdateConversationPreferencesRequest,
  type UpdatePresencePrivacyRequest,
  type UserReportSummaryDto,
} from '@milon-hobe/shared';
import { CurrentUser, type AuthPrincipal } from '../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ChatService } from './chat.service';

@Controller()
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('users/me/presence-privacy')
  async getPresencePrivacy(
    @CurrentUser() user: AuthPrincipal,
  ): Promise<{ showPresenceStatus: boolean }> {
    return this.chatService.getPresencePrivacy(user.userId);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Patch('users/me/presence-privacy')
  async updatePresencePrivacy(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(UpdatePresencePrivacySchema)) body: UpdatePresencePrivacyRequest,
  ): Promise<{ showPresenceStatus: boolean }> {
    return this.chatService.updatePresencePrivacy(user.userId, body.showPresenceStatus);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('conversations')
  async listConversations(
    @CurrentUser() user: AuthPrincipal,
    @Query(new ZodValidationPipe(ListConversationsQuerySchema)) query: ListConversationsQuery,
  ): Promise<ConversationSummaryDto[]> {
    return this.chatService.listConversations(user.userId, query);
  }

  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('conversations')
  @HttpCode(HttpStatus.OK)
  async ensureConversation(
    @CurrentUser() user: AuthPrincipal,
    @Body(new ZodValidationPipe(CreateConversationRequestSchema)) body: CreateConversationRequest,
    @Req() req: Request,
  ): Promise<ConversationSummaryDto> {
    return this.chatService.ensureConversationForConnection(
      user.userId,
      body.exclusiveConnectionId,
      req.ip,
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('conversations/:conversationId')
  async getConversation(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationIdParamSchema)) params: ConversationIdParam,
  ): Promise<ConversationSummaryDto> {
    return this.chatService.getConversationById(user.userId, params.conversationId);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('conversations/:conversationId/messages')
  async listMessages(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationIdParamSchema)) params: ConversationIdParam,
    @Query(new ZodValidationPipe(ListMessagesQuerySchema)) query: ListMessagesQuery,
  ): Promise<PaginatedMessagesResponse> {
    return this.chatService.listMessages(user.userId, params.conversationId, query);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('conversations/:conversationId/messages')
  @HttpCode(HttpStatus.CREATED)
  async sendMessage(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationIdParamSchema)) params: ConversationIdParam,
    @Body(new ZodValidationPipe(SendMessageRequestSchema)) body: SendMessageRequest,
    @Req() req: Request,
  ): Promise<MessageDto> {
    const result = await this.chatService.sendMessage(
      user.userId,
      params.conversationId,
      body,
      req.ip,
    );
    return result.message;
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Patch('conversations/:conversationId/messages/:messageId')
  async editMessage(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationMessageParamSchema)) params: ConversationMessageParam,
    @Body(new ZodValidationPipe(EditMessageRequestSchema)) body: EditMessageRequest,
  ): Promise<MessageDto> {
    return this.chatService.editMessage(user.userId, params.conversationId, params.messageId, body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Delete('conversations/:conversationId/messages/:messageId')
  @HttpCode(HttpStatus.OK)
  async deleteMessage(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationMessageParamSchema)) params: ConversationMessageParam,
  ): Promise<MessageDto> {
    return this.chatService.deleteMessage(user.userId, params.conversationId, params.messageId);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('conversations/:conversationId/messages/:messageId/reactions')
  @HttpCode(HttpStatus.OK)
  async addReaction(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationMessageParamSchema)) params: ConversationMessageParam,
    @Body(new ZodValidationPipe(AddReactionRequestSchema)) body: AddReactionRequest,
  ): Promise<{ reactions: MessageReactionSummaryDto[] }> {
    const reactions = await this.chatService.addReaction(
      user.userId,
      params.conversationId,
      params.messageId,
      body.reaction,
    );
    return { reactions };
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Delete('conversations/:conversationId/messages/:messageId/reactions/:reaction')
  @HttpCode(HttpStatus.OK)
  async removeReaction(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationReactionParamSchema))
    params: ConversationReactionParam,
  ): Promise<{ reactions: MessageReactionSummaryDto[] }> {
    const reactions = await this.chatService.removeReaction(
      user.userId,
      params.conversationId,
      params.messageId,
      params.reaction,
    );
    return { reactions };
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('conversations/:conversationId/read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationIdParamSchema)) params: ConversationIdParam,
    @Body(new ZodValidationPipe(MarkConversationReadRequestSchema))
    body: MarkConversationReadRequest,
  ): Promise<{ lastReadMessageId: string; readAt: string }> {
    return this.chatService.markRead(user.userId, params.conversationId, body.lastReadMessageId);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Patch('conversations/:conversationId/preferences')
  async updatePreferences(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationIdParamSchema)) params: ConversationIdParam,
    @Body(new ZodValidationPipe(UpdateConversationPreferencesSchema))
    body: UpdateConversationPreferencesRequest,
  ): Promise<ConversationSummaryDto> {
    return this.chatService.updatePreferences(user.userId, params.conversationId, body);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('conversations/:conversationId/report')
  @HttpCode(HttpStatus.CREATED)
  async reportConversation(
    @CurrentUser() user: AuthPrincipal,
    @Param(new ZodValidationPipe(ConversationIdParamSchema)) params: ConversationIdParam,
    @Body(new ZodValidationPipe(ReportConversationRequestSchema)) body: ReportConversationRequest,
    @Req() req: Request,
  ): Promise<UserReportSummaryDto> {
    return this.chatService.reportConversation(user.userId, params.conversationId, body, req.ip);
  }
}
