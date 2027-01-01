import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { BlocksService } from '../blocks/blocks.service';
import { RedisService } from '../redis/redis.service';
import { MatchingEligibilityService } from './matching-eligibility.service';
import { RELEASE_LOCK_IF_OWNER_LUA, RENEW_LOCK_IF_OWNER_LUA } from './matching-lua.scripts';
import { MATCH_QUEUE_CONFIG, MatchingRedisKeys } from './matching-queue.constants';
import { MatchingQueueService } from './matching-queue.service';
import {
  MatchingPreferencesService,
  type MatchingCandidateProfile,
} from './matching-preferences.service';

export interface WorkerCycleSummary {
  skipped: boolean;
  reason?:
    | 'STOPPING'
    | 'SINGLE_FLIGHT'
    | 'REDIS_UNAVAILABLE'
    | 'LOCK_NOT_ACQUIRED'
    | 'LEASE_LOST'
    | 'TIME_BUDGET_REACHED'
    | 'ERROR';
  candidatesScanned: number;
  eligibleCandidates: number;
  ineligibleSkipped: number;
  pairsAttempted: number;
  matchesCommitted: number;
  reservationConflicts: number;
  durationMs: number;
}

export interface WorkerHealthSnapshot {
  enabled: boolean;
  running: boolean;
  lastCycleAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  lastErrorSummary: string | null;
}

interface EligibleQueueCandidate {
  userId: string;
  sessionId: string;
  profile: MatchingCandidateProfile;
}

function sanitizeErrorSummary(error: unknown): string {
  const raw = error instanceof Error ? error.message : 'Worker cycle error';
  // Never leak emails, UUIDs, URLs, or credentials in health snapshots/logs.
  return raw
    .replace(/redis(s)?:\/\/\S+/gi, '[redis-url]')
    .replace(/postgres(ql)?:\/\/\S+/gi, '[db-url]')
    .slice(0, 120);
}

@Injectable()
export class MatchingWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchingWorkerService.name);
  private readonly enabled: boolean;
  private readonly autoStart: boolean;
  private readonly intervalMs: number;
  private readonly maxPairsPerCycle: number;

  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private runningInProcess = false;
  private activeCyclePromise: Promise<WorkerCycleSummary> | null = null;

  private lastCycleAt: string | null = null;
  private lastSuccessAt: string | null = null;
  private consecutiveFailures = 0;
  private lastErrorSummary: string | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly queueService: MatchingQueueService,
    private readonly eligibilityService: MatchingEligibilityService,
    private readonly preferencesService: MatchingPreferencesService,
    private readonly blocksService: BlocksService,
    config: ConfigService,
  ) {
    const nodeEnv = config.get<string>('NODE_ENV');
    this.enabled = config.get<boolean>('MATCH_WORKER_ENABLED') ?? true;
    // Automatic scheduling is always disabled under NODE_ENV=test for deterministic tests.
    this.autoStart = nodeEnv !== 'test' && this.enabled;
    this.intervalMs = config.get<number>('MATCH_WORKER_INTERVAL_MS') ?? 2_500;
    this.maxPairsPerCycle = config.get<number>('MATCH_WORKER_MAX_PAIRS_PER_CYCLE') ?? 20;
  }

  onModuleInit(): void {
    this.stopping = false;
    if (!this.autoStart) {
      return;
    }
    this.logger.log(
      `Matching worker started (intervalMs=${this.intervalMs}, maxPairsPerCycle=${this.maxPairsPerCycle}).`,
    );
    this.scheduleNextTick(this.intervalMs);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.activeCyclePromise) {
      const timeout = new Promise<void>((resolve) => {
        const handle = setTimeout(resolve, MATCH_QUEUE_CONFIG.workerShutdownTimeoutMs);
        handle.unref();
      });
      await Promise.race([this.activeCyclePromise.then(() => undefined), timeout]);
    }

    if (this.autoStart) {
      this.logger.log('Matching worker stopped.');
    }
  }

  getHealthSnapshot(): WorkerHealthSnapshot {
    return {
      enabled: this.enabled,
      running: this.runningInProcess,
      lastCycleAt: this.lastCycleAt,
      lastSuccessAt: this.lastSuccessAt,
      consecutiveFailures: this.consecutiveFailures,
      lastErrorSummary: this.lastErrorSummary,
    };
  }

  /**
   * Acquires the dedicated worker distributed lock (separate from sweeper lock).
   */
  async acquireLock(lockKey: string, ttlMs: number): Promise<string | null> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return null;
    }
    const ownerToken = randomUUID();
    const res = await client.set(lockKey, ownerToken, 'PX', ttlMs, 'NX');
    return res === 'OK' ? ownerToken : null;
  }

  /**
   * Atomically extends the worker lock TTL ONLY if still held by ownerToken.
   */
  async renewLock(lockKey: string, ownerToken: string, ttlMs: number): Promise<boolean> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return false;
    }
    const res = await client.eval(RENEW_LOCK_IF_OWNER_LUA, 1, lockKey, ownerToken, String(ttlMs));
    return Number(res) === 1;
  }

  /**
   * Atomically releases the worker lock ONLY if still held by ownerToken.
   */
  async releaseLock(lockKey: string, ownerToken: string): Promise<boolean> {
    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      return false;
    }
    const res = await client.eval(RELEASE_LOCK_IF_OWNER_LUA, 1, lockKey, ownerToken);
    return Number(res) === 1;
  }

  /**
   * Executes one bounded matching worker pass guarded by single-flight state,
   * dedicated distributed worker lock, owner-safe lease renewal, and cycle time budget.
   */
  async runCycle(now: Date = new Date()): Promise<WorkerCycleSummary> {
    const startMs = Date.now();
    const baseSummary: WorkerCycleSummary = {
      skipped: false,
      candidatesScanned: 0,
      eligibleCandidates: 0,
      ineligibleSkipped: 0,
      pairsAttempted: 0,
      matchesCommitted: 0,
      reservationConflicts: 0,
      durationMs: 0,
    };

    if (this.stopping) {
      return { ...baseSummary, skipped: true, reason: 'STOPPING' };
    }

    if (this.runningInProcess) {
      return { ...baseSummary, skipped: true, reason: 'SINGLE_FLIGHT' };
    }

    const client = this.redis.getClient();
    if (!client || this.redis.getStatus() !== 'ready') {
      this.recordFailure('Redis unavailable');
      return { ...baseSummary, skipped: true, reason: 'REDIS_UNAVAILABLE' };
    }

    this.runningInProcess = true;
    this.lastCycleAt = now.toISOString();

    const workPromise = this.executeLockedCycle(startMs, now, baseSummary);
    this.activeCyclePromise = workPromise;

    try {
      return await workPromise;
    } finally {
      this.activeCyclePromise = null;
      this.runningInProcess = false;
    }
  }

  private scheduleNextTick(delayMs: number): void {
    if (this.stopping || !this.autoStart) {
      return;
    }
    this.timer = setTimeout(() => {
      void this.runCycle().then(() => {
        const nextDelay =
          this.consecutiveFailures > 0
            ? Math.min(
                MATCH_QUEUE_CONFIG.workerBackoffBaseMs * 2 ** (this.consecutiveFailures - 1),
                MATCH_QUEUE_CONFIG.workerBackoffMaxMs,
              )
            : this.intervalMs;
        this.scheduleNextTick(nextDelay);
      });
    }, delayMs);
    this.timer.unref();
  }

  private async executeLockedCycle(
    startMs: number,
    now: Date,
    summary: WorkerCycleSummary,
  ): Promise<WorkerCycleSummary> {
    const lockKey = MatchingRedisKeys.workerLock();
    let ownerToken: string | null = null;

    try {
      ownerToken = await this.acquireLock(lockKey, MATCH_QUEUE_CONFIG.workerLockTtlMs);
      if (!ownerToken) {
        return {
          ...summary,
          skipped: true,
          reason: 'LOCK_NOT_ACQUIRED',
          durationMs: Date.now() - startMs,
        };
      }

      const window = await this.queueService.getWaitingCandidateWindow(
        MATCH_QUEUE_CONFIG.candidateWindowSize,
      );
      const candidateEntries = window.candidates;
      summary.candidatesScanned = candidateEntries.length;

      // Prefetch each candidate's eligibility once to avoid N^2 repeated DB reads.
      const eligible: EligibleQueueCandidate[] = [];
      for (const entry of candidateEntries) {
        if (this.stopping || Date.now() - startMs >= MATCH_QUEUE_CONFIG.workerCycleBudgetMs) {
          summary.reason = this.stopping ? 'STOPPING' : 'TIME_BUDGET_REACHED';
          break;
        }

        const userId = entry.userId;
        const ticket = await this.queueService.getTicket(userId);
        if (!ticket || ticket.status !== 'WAITING') {
          summary.ineligibleSkipped += 1;
          continue;
        }

        const check = await this.eligibilityService.evaluateUserEligibility(userId, now, {
          allowedActiveSessionId: ticket.sessionId,
        });
        if (!check.eligible) {
          summary.ineligibleSkipped += 1;
          continue;
        }

        eligible.push({
          userId,
          sessionId: ticket.sessionId,
          profile: check.candidate,
        });
      }
      summary.eligibleCandidates = eligible.length;

      const reservedUsers = new Set<string>();

      for (let i = 0; i < eligible.length; i += 1) {
        if (summary.matchesCommitted >= this.maxPairsPerCycle) {
          break;
        }
        if (this.stopping) {
          summary.reason = 'STOPPING';
          break;
        }
        if (Date.now() - startMs >= MATCH_QUEUE_CONFIG.workerCycleBudgetMs) {
          summary.reason = 'TIME_BUDGET_REACHED';
          break;
        }

        const candA = eligible[i]!;
        if (reservedUsers.has(candA.userId)) {
          continue;
        }

        for (let j = i + 1; j < eligible.length; j += 1) {
          if (summary.matchesCommitted >= this.maxPairsPerCycle) {
            break;
          }
          if (this.stopping || Date.now() - startMs >= MATCH_QUEUE_CONFIG.workerCycleBudgetMs) {
            summary.reason = this.stopping ? 'STOPPING' : 'TIME_BUDGET_REACHED';
            break;
          }

          const candB = eligible[j]!;
          if (reservedUsers.has(candB.userId)) {
            continue;
          }

          // Pure in-memory mutual compatibility filter before hitting locks or transactions.
          const compat = this.preferencesService.evaluateMutualCompatibility(
            candA.profile,
            candB.profile,
          );
          if (!compat.compatible) {
            continue;
          }

          const [blocked, inCooldown] = await Promise.all([
            this.blocksService.isBlockedBetween(candA.userId, candB.userId),
            this.queueService.isPairInCooldown(candA.userId, candB.userId),
          ]);
          if (blocked || inCooldown) {
            continue;
          }

          // Owner-safe lease renewal before each atomic reservation attempt.
          const renewed = await this.renewLock(
            lockKey,
            ownerToken,
            MATCH_QUEUE_CONFIG.workerLockTtlMs,
          );
          if (!renewed) {
            summary.reason = 'LEASE_LOST';
            this.recordFailure('Worker lock lease lost');
            summary.durationMs = Date.now() - startMs;
            return summary;
          }

          summary.pairsAttempted += 1;
          const result = await this.queueService.attemptReserveAndMatch(
            candA.userId,
            candB.userId,
            now,
          );

          if (result.committed) {
            reservedUsers.add(candA.userId);
            reservedUsers.add(candB.userId);
            summary.matchesCommitted += 1;
            break; // Move on to next unmatched candA
          }

          summary.reservationConflicts += 1;
        }
      }

      // Advance/reset rotating cursor ONLY when this window finished processing cleanly
      // under our live lock lease so a budget stop or shutdown never skips unprocessed entries.
      if (summary.reason === undefined) {
        const lastEntry = candidateEntries[candidateEntries.length - 1];
        const midEntry = candidateEntries[Math.floor((candidateEntries.length - 1) / 2)];
        const startEntry = candidateEntries[0];
        const nextCursor =
          window.reachedEnd || !lastEntry
            ? null
            : {
                ...lastEntry,
                anchorMid: midEntry?.userId,
                anchorStart: startEntry?.userId,
              };
        await this.queueService.commitWorkerCursor(lockKey, ownerToken, nextCursor);
      }

      this.consecutiveFailures = 0;
      this.lastErrorSummary = null;
      this.lastSuccessAt = new Date().toISOString();
      summary.durationMs = Date.now() - startMs;

      if (summary.matchesCommitted > 0 || summary.reservationConflicts > 0) {
        this.logger.log(
          `Worker cycle complete: scanned=${summary.candidatesScanned} eligible=${summary.eligibleCandidates} attempted=${summary.pairsAttempted} committed=${summary.matchesCommitted} conflicts=${summary.reservationConflicts} durationMs=${summary.durationMs}`,
        );
      }

      return summary;
    } catch (error) {
      const safeMessage = sanitizeErrorSummary(error);
      this.recordFailure(safeMessage);
      this.logger.warn(`Matching worker cycle failed: ${safeMessage}`);
      return {
        ...summary,
        skipped: false,
        reason: 'ERROR',
        durationMs: Date.now() - startMs,
      };
    } finally {
      if (ownerToken) {
        try {
          await this.releaseLock(lockKey, ownerToken);
        } catch {
          // Bounded lock TTL guarantees eventual release if Redis dropped mid-cycle.
        }
      }
    }
  }

  private recordFailure(message: string): void {
    this.consecutiveFailures += 1;
    this.lastErrorSummary = message;
  }
}
