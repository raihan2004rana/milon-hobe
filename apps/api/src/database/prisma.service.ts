import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly pool: Pool | null;
  private readonly hasDatabaseUrl: boolean;

  constructor(config: ConfigService) {
    const databaseUrl = config.get<string>('DATABASE_URL');
    if (databaseUrl) {
      const pool = new Pool({ connectionString: databaseUrl });
      const adapter = new PrismaPg(pool);
      super({ adapter });
      this.pool = pool;
      this.hasDatabaseUrl = true;
    } else {
      // Allow API boot in non-DB unit/health-liveness contexts without crashing.
      const dummyPool = new Pool({ connectionString: 'postgresql://unconfigured:5432/none' });
      super({ adapter: new PrismaPg(dummyPool) });
      this.pool = dummyPool;
      this.hasDatabaseUrl = false;
    }
  }

  async onModuleInit(): Promise<void> {
    if (!this.hasDatabaseUrl) {
      this.logger.warn(
        'DATABASE_URL is not configured; database readiness check will report down.',
      );
      return;
    }
    try {
      await this.$connect();
    } catch (error) {
      this.logger.error(
        'Failed to connect to PostgreSQL on startup',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    if (this.pool) {
      await this.pool.end();
    }
  }

  async isHealthy(): Promise<boolean> {
    if (!this.hasDatabaseUrl) {
      return false;
    }
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
