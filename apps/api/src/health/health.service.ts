import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthResponse, NodeEnv } from '@milon-hobe/shared';
import { PrismaService } from '../database/prisma.service';
import { RedisService, type RedisReadinessState } from '../redis/redis.service';

export interface ReadinessResponse {
  status: 'ready';
  database: 'up';
  redis: Exclude<RedisReadinessState, 'down'>;
  timestamp: string;
}

@Injectable()
export class HealthService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  getHealth(): HealthResponse {
    const environment = this.config.get<NodeEnv>('NODE_ENV') ?? 'development';

    return {
      status: 'ok',
      service: 'milon-hobe-api',
      timestamp: new Date().toISOString(),
      environment,
      uptimeSeconds: Number(process.uptime().toFixed(2)),
    };
  }

  async getReadiness(): Promise<ReadinessResponse> {
    const [databaseHealthy, redisState] = await Promise.all([
      this.prisma.isHealthy(),
      this.redis.getReadinessState(),
    ]);

    if (!databaseHealthy || redisState === 'down') {
      throw new ServiceUnavailableException({
        message: 'Service dependencies are not ready',
        status: 'not_ready',
        database: databaseHealthy ? 'up' : 'down',
        redis: redisState,
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: 'ready',
      database: 'up',
      redis: redisState,
      timestamp: new Date().toISOString(),
    };
  }
}
