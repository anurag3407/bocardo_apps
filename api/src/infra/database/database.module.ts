import { Global, Inject, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool, types } from 'pg';
import { ENV, type Env } from '../../config/env';
import { DB, type Db } from './database';
import type { Database } from './db.types';

// int8 (count(*), sums) → number. Values stay far below 2^53 at our scale.
types.setTypeParser(20, (v) => Number(v));

@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [ENV],
      useFactory: (env: Env): Db => {
        const pool = new Pool({
          connectionString: env.DATABASE_URL,
          max: env.DATABASE_POOL_MAX,
          idleTimeoutMillis: 30_000,
          // Bound both connection setup and queue time during saturation.
          connectionTimeoutMillis: 5_000,
        });
        const logger = new Logger('DatabasePool');
        // pg emits idle connection failures through the pool's error event.
        pool.on('error', () => logger.error('Idle database connection lost'));
        pool.on('connect', (client) => {
          client.query('SET search_path TO public, extensions;').catch(() => {});
        });
        return new Kysely<Database>({
          dialect: new PostgresDialect({ pool }),
        });
      },
    },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnModuleDestroy {
  constructor(@Inject(DB) private readonly db: Db) {}

  async onModuleDestroy() {
    await this.db.destroy();
  }
}
