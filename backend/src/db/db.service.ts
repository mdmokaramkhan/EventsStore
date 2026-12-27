import { ConflictException, HttpException,Injectable, InternalServerErrorException, Logger, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import pg from 'pg';
import { SCHEMA } from './schema.js';

// Optional local settings file (gitignored). Variables already set in the shell win.
try {
  process.loadEnvFile('.env.local');
} catch (err: any) {
  if (err.code !== 'ENOENT') throw err;
}

const DEFAULT_URL = 'postgresql://localhost:5432/eventsstore';

@Injectable()
export class Db implements OnModuleDestroy {
  private readonly logger = new Logger('Db');
  private readonly pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL || DEFAULT_URL,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30_000,
    query_timeout: 35_000,
  });
  private schema?: Promise<unknown>;

  constructor() {
    // Without a listener, a dropped idle connection stops the process.
    this.pool.on('error', (err: any) => this.logger.warn(`db_idle_error code=${err.code}`));
  }

  /** Creates the tables if missing. Tried again on the next call if it failed. */
  ready(): Promise<unknown> {
    this.schema ??= this.pool.query(SCHEMA).catch((err) => {
      this.schema = undefined;
      throw err;
    });
    return this.schema;
  }

  async query<T extends pg.QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<pg.QueryResult<T>> {
    try {
      await this.ready();
      return await this.pool.query<T>(sql, params);
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      // A taken name or email: not a fault. Callers replace this with their own message.
      if (err.code === '23505') throw new ConflictException();
      // Only the code is logged: database error messages can quote event data.
      this.logger.error(`db_error code=${err.code ?? 'none'}`);
      // 22, 23, 42 are bad data or bad SQL; anything else is worth a resend.
      if (/^(22|23|42)[0-9A-Z]{3}$/.test(err.code)) throw new InternalServerErrorException();
      throw new ServiceUnavailableException('Database unavailable');
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
