import { ConflictException, HttpException, Injectable, InternalServerErrorException, Logger, OnModuleDestroy, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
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
  private readonly pool = this.newPool({ connectionTimeoutMillis: 5000 });
  // Long reports get two connections of their own, so sending events is never starved.
  // A report waits up to 35 s for one of them.
  private readonly reports = this.newPool({ max: 2, connectionTimeoutMillis: 35_000 });
  private schema?: Promise<unknown>;

  private newPool(config: pg.PoolConfig) {
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL || DEFAULT_URL,
      statement_timeout: 30_000,
      query_timeout: 35_000,
      ...config,
    });
    // Without a listener, a dropped idle connection stops the process.
    pool.on('error', (err: any) => this.logger.warn(`db_idle_error code=${err.code}`));
    return pool;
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
    } catch (err) {
      return this.fail(err);
    }
  }

  /**
   * For calculations that read many rows. Running out of time is 422, not "database down".
   * `gone` aborts when the caller disconnects, so its query doesn't hold up others.
   */
  async report<T extends pg.QueryResultRow = any>(
    sql: string,
    params: unknown[],
    gone: AbortSignal,
    tooSlow = 'Could not calculate the funnel. It may be too large; try fewer days.',
  ): Promise<pg.QueryResult<T>> {
    try {
      await this.ready();
      return await this.cancellable<T>(sql, params, gone);
    } catch (err: any) {
      // Nobody is left to read the answer, and a cancelled query is not a time limit.
      if (gone.aborted) throw new HttpException('Client closed request', 499);
      // 57014 is the statement time limit; the others are the client's own limits.
      if (err.code === '57014' || /timeout/i.test(err.code ? '' : err.message)) {
        this.logger.warn('db_report_timeout');
        throw new UnprocessableEntityException(tooSlow);
      }
      return this.fail(err);
    }
  }

  private async cancellable<T extends pg.QueryResultRow>(sql: string, params: unknown[], gone: AbortSignal) {
    const client = await this.reports.connect();
    // Without a listener, a connection dropped while checked out stops the process.
    const ignore = () => {};
    client.on('error', ignore);
    let cancelled: Promise<unknown> | undefined;
    const cancel = () => {
      // processID is the server's id for this connection; @types/pg leaves it out.
      cancelled = this.pool
        .query('SELECT pg_cancel_backend($1)', [(client as unknown as { processID: number }).processID])
        .catch((err: any) => this.logger.warn(`db_cancel_failed code=${err.code ?? 'none'}`));
    };
    let failed = true;
    try {
      gone.throwIfAborted(); // Left while waiting for the connection: don't start.
      gone.addEventListener('abort', cancel);
      const result = await client.query<T>(sql, params);
      failed = false;
      return result;
    } finally {
      gone.removeEventListener('abort', cancel);
      await cancelled;
      // A connection that was sent a cancel is closed, so the cancel can't hit its next query.
      const close = failed || cancelled !== undefined;
      if (!close) client.off('error', ignore);
      client.release(close);
    }
  }

  private fail(err: any): never {
    if (err instanceof HttpException) throw err;
    // A taken name or email: not a fault. Callers replace this with their own message.
    if (err.code === '23505') throw new ConflictException();
    // Only the code is logged: database error messages can quote event data.
    this.logger.error(`db_error code=${err.code ?? 'none'}`);
    // 22, 23, 42 are bad data or bad SQL; anything else is worth a resend.
    if (/^(22|23|42)[0-9A-Z]{3}$/.test(err.code)) throw new InternalServerErrorException();
    throw new ServiceUnavailableException('Database unavailable');
  }

  async onModuleDestroy() {
    await Promise.all([this.pool.end(), this.reports.end()]);
  }
}
