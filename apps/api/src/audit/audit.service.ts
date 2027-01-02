import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

const ALLOWED_METADATA_KEYS = new Set([
  'reason',
  'policyVersion',
  'consentType',
  'role',
  'revokedCount',
  'outcome',
  'visibility',
  'step',
  'count',
  'previousStatus',
  'nextStatus',
  'durationHours',
  'reportId',
  'appealId',
]);

export interface AuditEventInput {
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome?: string | null;
  reason?: string | null;
  requestId?: string | null;
  metadata?: Record<string, string | number | boolean>;
  ipAddress?: string | null;
  /**
   * When true, persistence errors are rethrown instead of swallowed so critical
   * privileged/security mutations (and their surrounding Prisma transaction) fail closed.
   */
  critical?: boolean;
}

export function hashIpAddress(ipAddress: string | null | undefined, salt: string): string | null {
  if (!ipAddress) {
    return null;
  }
  return createHash('sha256').update(`${salt}:${ipAddress}`).digest('hex');
}

export function sanitizeAuditMetadata(
  metadata: Record<string, string | number | boolean> | undefined,
): Prisma.InputJsonObject | undefined {
  if (!metadata) {
    return undefined;
  }
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (ALLOWED_METADATA_KEYS.has(key)) {
      clean[key] = value;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  private readonly ipSalt: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.ipSalt = config.get<string>('IP_HASH_SALT') ?? 'dev_only_non_secret_ip_salt_change_me';
  }

  async record(input: AuditEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    const ipHash = hashIpAddress(input.ipAddress, this.ipSalt);
    const metadata = sanitizeAuditMetadata(input.metadata);
    const outcome =
      input.outcome ?? (typeof metadata?.['outcome'] === 'string' ? metadata['outcome'] : null);
    const reason =
      input.reason ?? (typeof metadata?.['reason'] === 'string' ? metadata['reason'] : null);

    try {
      await client.auditLog.create({
        data: {
          actorUserId: input.actorUserId ?? null,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId ?? null,
          outcome: outcome ? outcome.slice(0, 32) : null,
          reason: reason ? reason.slice(0, 120) : null,
          requestId: input.requestId ? input.requestId.slice(0, 64) : null,
          metadata,
          ipHash,
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to persist audit event ${input.action}`,
        error instanceof Error ? error.message : String(error),
      );
      if (input.critical) {
        throw error;
      }
    }
  }
}
