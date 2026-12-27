import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Db } from '../db/db.service.js';
import { DEFAULT_APP } from './apps.service.js';
import { hashKey, type NewEvent } from './event-format.js';
import { isUuid, type Filter, type SearchQuery } from './search-query.js';

export interface StoredEvent {
  id: string; // server UUID
  createdAt: string; // server receive time
  body: unknown; // as sent; batch fields merged in
  appId: string;
  eventId: string;
  name: string;
  occurredAt: string;
  deviceId: string | null;
  userId: string | null;
  sessionId: string | null;
  platform: string | null;
  appVersion: string | null;
  screen: string | null;
  properties: Record<string, unknown>;
}

const RETENTION_MS = 90 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const CLEANUP_CHUNK = 10_000;

const toEvent = (r: any): StoredEvent => ({
  id: r.id,
  createdAt: r.received_at.toISOString(),
  body: r.body,
  appId: r.app_id,
  eventId: r.event_id,
  name: r.name,
  occurredAt: r.occurred_at.toISOString(),
  deviceId: r.device_id,
  userId: r.user_id,
  sessionId: r.session_id,
  platform: r.platform,
  appVersion: r.app_version,
  screen: r.screen,
  properties: r.properties,
});

// One statement, so the events, devices and identities are saved together or not at all.
const INSERT = `
WITH input AS (
  SELECT r.*, t.n
  FROM json_array_elements($1::json) WITH ORDINALITY AS t(e, n),
  LATERAL json_to_record(t.e) AS r(id uuid, event_id text, name text, occurred_at timestamptz, device_id text,
    user_id text, session_id text, platform text, app_version text, screen text, properties jsonb, body json)
), ins AS (
  INSERT INTO events (id, app_id, event_id, name, occurred_at, received_at, device_id, user_id, session_id,
    platform, app_version, screen, properties, body)
  SELECT id, $2, event_id, name, occurred_at, $3, device_id, user_id, session_id,
    platform, app_version, screen, properties, body
  FROM input ORDER BY n
  ON CONFLICT (app_id, event_id) DO NOTHING
  RETURNING *
), seen_devices AS (
  INSERT INTO devices (app_id, device_id, first_seen_at, last_seen_at)
  SELECT app_id, device_id, min(occurred_at), max(occurred_at) FROM ins
  WHERE device_id IS NOT NULL GROUP BY app_id, device_id ORDER BY device_id
  ON CONFLICT (app_id, device_id) DO UPDATE SET
    first_seen_at = least(devices.first_seen_at, excluded.first_seen_at),
    last_seen_at = greatest(devices.last_seen_at, excluded.last_seen_at)
), seen_identities AS (
  INSERT INTO identities (app_id, device_id, user_id, first_seen_at)
  SELECT app_id, device_id, user_id, min(occurred_at) FROM ins
  WHERE device_id IS NOT NULL AND user_id IS NOT NULL GROUP BY app_id, device_id, user_id ORDER BY device_id, user_id
  ON CONFLICT (app_id, device_id, user_id) DO UPDATE SET
    first_seen_at = least(identities.first_seen_at, excluded.first_seen_at)
)
SELECT * FROM ins`;

/** The only events a person may see or delete: those of apps they own. */
const ownedBy = (param: string) => `app_id IN (SELECT id FROM apps WHERE owner_id = ${param})`;

/** SQL for one filter on the flattened `body`. Text compare ignores case; a missing field matches only `not_equals`. */
function filterSql({ key, op, value }: Filter, add: (v: unknown) => string) {
  const field = `SELECT 1 FROM es_flatten(body) f WHERE f.key = ${add(key)}`;
  if (op === 'exists') return `EXISTS (${field})`;
  if (op === 'contains') return `EXISTS (${field} AND strpos(lower(f.value), lower(${add(value)})) > 0)`;
  if (op === 'equals' || op === 'not_equals') {
    const not = op === 'equals' ? '' : 'NOT ';
    return `${not}EXISTS (${field} AND lower(f.value) = lower(${add(value)}))`;
  }
  const sign = op === 'gt' ? '>' : '<';
  const text = `f.value ${sign} ${add(value)}::text`;
  if (value.trim() === '' || Number.isNaN(Number(value))) return `EXISTS (${field} AND ${text})`;
  const number = `es_number(f.value) ${sign} ${add(String(Number(value)))}::numeric`;
  return `EXISTS (${field} AND CASE WHEN es_number(f.value) IS NULL THEN ${text} ELSE ${number} END)`;
}

@Injectable()
export class EventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Events');
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: Db) {}

  onModuleInit() {
    // Not awaited: the API starts even when the database is down, and answers 503.
    void this.cleanup();
    this.timer = setInterval(() => void this.cleanup(), DAY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** The app a key belongs to. No header means the Default app; a bad one never does. */
  async appIdFor(key: string | undefined): Promise<string> {
    if (key === undefined) return DEFAULT_APP;
    const { rows } = await this.db.query('SELECT id FROM apps WHERE key_hash = $1 AND revoked_at IS NULL', [hashKey(key)]);
    if (!rows[0]) throw new UnauthorizedException('Invalid app key');
    return rows[0].id;
  }

  /** Returns one event per input, in order. A repeated eventId returns the first one stored. */
  async create(appId: string, events: NewEvent[], createdAt: Date): Promise<StoredEvent[]> {
    const input = events.map((e) => ({
      id: randomUUID(),
      event_id: e.eventId,
      name: e.name,
      occurred_at: e.occurredAt,
      device_id: e.deviceId,
      user_id: e.userId,
      session_id: e.sessionId,
      platform: e.platform,
      app_version: e.appVersion,
      screen: e.screen,
      properties: e.properties,
      body: e.body,
    }));
    const inserted = await this.db.query(INSERT, [JSON.stringify(input), appId, createdAt.toISOString()]);
    const stored = new Map(inserted.rows.map((r) => [r.event_id, toEvent(r)]));
    const earlier = events.map((e) => e.eventId).filter((id) => !stored.has(id));
    if (earlier.length) {
      const { rows } = await this.db.query('SELECT * FROM events WHERE app_id = $1 AND event_id = ANY($2)', [appId, earlier]);
      for (const r of rows) stored.set(r.event_id, toEvent(r));
    }
    return events.map((e) => stored.get(e.eventId)!);
  }

  private async checkApp(appId: string, userId: string) {
    const app = await this.db.query('SELECT 1 FROM apps WHERE id = $1 AND owner_id = $2', [appId, userId]);
    if (!app.rowCount) throw new BadRequestException('Unknown appId');
  }

  async findAll(userId: string): Promise<StoredEvent[]> {
    const { rows } = await this.db.query(
      `SELECT * FROM events WHERE ${ownedBy('$1')} ORDER BY received_at DESC, seq DESC LIMIT 500`,
      [userId],
    );
    return rows.map(toEvent);
  }

  findOne(id: string, userId: string) {
    return this.one(`SELECT * FROM events WHERE id = $1 AND ${ownedBy('$2')}`, id, userId);
  }

  remove(id: string, userId: string) {
    return this.one(`DELETE FROM events WHERE id = $1 AND ${ownedBy('$2')} RETURNING *`, id, userId);
  }

  private async one(sql: string, id: string, userId: string): Promise<StoredEvent> {
    const row = isUuid(id) ? (await this.db.query(sql, [id, userId])).rows[0] : undefined;
    if (!row) throw new NotFoundException(`Event ${id} not found`);
    return toEvent(row);
  }

  async removeMany(ids: string[], userId: string): Promise<{ deleted: number }> {
    const { rowCount } = await this.db.query(`DELETE FROM events WHERE id = ANY($1::uuid[]) AND ${ownedBy('$2')}`, [
      ids.filter(isUuid),
      userId,
    ]);
    return { deleted: rowCount ?? 0 };
  }

  /** Deletes events, devices and identities: of all my apps, or one of them. */
  async clear(userId: string, appId?: string): Promise<{ deleted: number }> {
    if (appId !== undefined) await this.checkApp(appId, userId);
    const where = `WHERE ${ownedBy('$1')}${appId === undefined ? '' : ' AND app_id = $2'}`;
    const { rows } = await this.db.query(
      `WITH d AS (DELETE FROM devices ${where}), i AS (DELETE FROM identities ${where}),
        e AS (DELETE FROM events ${where} RETURNING 1)
      SELECT count(*)::int AS deleted FROM e`,
      appId === undefined ? [userId] : [userId, appId],
    );
    return { deleted: rows[0].deleted };
  }

  async search(q: SearchQuery, userId: string) {
    if (q.appId) await this.checkApp(q.appId, userId);
    const params: unknown[] = [];
    const add = (v: unknown) => `$${params.push(v)}`;
    const where = [ownedBy(add(userId))];
    if (q.appId) where.push(`app_id = ${add(q.appId)}`);
    if (q.from) where.push(`received_at >= ${add(q.from.toISOString())}`);
    if (q.to) where.push(`received_at <= ${add(q.to.toISOString())}`);
    if (q.search) {
      const term = add(q.search);
      where.push(`strpos(lower((id::text || ' ' || body::text) COLLATE "und-x-icu"), lower(${term})) > 0`);
    }
    for (const filter of q.filters) where.push(filterSql(filter, add));
    const matching = `FROM events WHERE ${where.join(' AND ')}`;

    // Both come from fixed lists, never from the request text.
    const direction = q.order === 'asc' ? 'ASC' : 'DESC';
    const columns = q.sort === 'occurredAt' ? ['occurred_at', 'received_at', 'seq'] : ['received_at', 'seq'];
    const order = columns.map((c) => `${c} ${direction}`).join(', ');

    const [items, total, stats] = await Promise.all([
      this.db.query(
        `SELECT * ${matching} ORDER BY ${order} LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
        params,
      ),
      this.db.query(`SELECT count(*)::int AS total ${matching}`, params),
      this.db.query(
        `SELECT count(*)::int AS total, (count(*) FILTER (WHERE received_at >= $1))::int AS last24h,
          max(received_at) AS latest FROM events WHERE ${ownedBy('$2')}${q.appId ? ' AND app_id = $3' : ''}`,
        [new Date(Date.now() - DAY_MS).toISOString(), userId, ...(q.appId ? [q.appId] : [])],
      ),
    ]);
    const s = stats.rows[0];
    return {
      items: items.rows.map(toEvent),
      total: total.rows[0].total as number,
      page: q.page,
      pageSize: q.pageSize,
      stats: { total: s.total, last24h: s.last24h, latestAt: s.latest?.toISOString() ?? null },
    };
  }

  async fields(userId: string, appId?: string) {
    if (appId) await this.checkApp(appId, userId);
    const { rows } = await this.db.query(
      `WITH s AS (
        SELECT body FROM events WHERE ${ownedBy('$1')}${appId ? ' AND app_id = $2' : ''} ORDER BY received_at DESC, seq DESC LIMIT 5000
      )
      SELECT (SELECT count(*)::int FROM s) AS sampled,
        (SELECT coalesce(json_agg(x), '[]') FROM (
          SELECT f.key, count(*)::int AS count FROM s, es_flatten(s.body) f
          GROUP BY f.key ORDER BY count(*) DESC, f.key COLLATE "C"
        ) x) AS fields`,
      appId ? [userId, appId] : [userId],
    );
    return rows[0] as { sampled: number; fields: { key: string; count: number }[] };
  }

  /** Deletes events older than 90 days, a chunk at a time. Devices and identities stay. */
  private async cleanup() {
    const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
    let total = 0;
    try {
      let deleted: number;
      do {
        const result = await this.db.query(
          `DELETE FROM events WHERE seq IN (SELECT seq FROM events WHERE received_at < $1 LIMIT ${CLEANUP_CHUNK})`,
          [cutoff],
        );
        deleted = result.rowCount ?? 0;
        total += deleted;
      } while (deleted === CLEANUP_CHUNK);
      if (total) this.logger.log(`events_cleanup deleted=${total}`);
      await this.db.query('DELETE FROM sessions WHERE expires_at < now()');
    } catch {
      this.logger.warn('events_cleanup failed, next try in 24 hours');
    }
  }
}
