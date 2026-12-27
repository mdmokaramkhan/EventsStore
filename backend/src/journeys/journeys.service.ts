import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Me } from '../auth/access.js';
import { Db } from '../db/db.service.js';
import { isUuid, readParams } from '../events/search-query.js';
import { earliestStart, readDays, readObject, readRange, readText } from '../funnels/funnel-settings.js';
import {
  ITEMS_PAGE,
  type ItemsCursor,
  type Kind,
  pathsSql,
  personSql,
  type Position,
  SESSIONS_PAGE,
  sessionEventsSql,
  sessionsSql,
} from './journey-sql.js';

const PERSON_TOO_SLOW = 'This person has too many events to load in time. Try again.';
const PATHS_TOO_SLOW = 'Could not work out the paths. There may be too much data; try fewer days.';

export interface TimelineEvent {
  id: string;
  name: string;
  screen: string | null;
  occurredAt: string;
  userId: string | null;
  beforeLogin: boolean;
  signedInHere: boolean;
}

const toItem = (r: any): TimelineEvent => ({
  id: r.id,
  name: r.name,
  screen: r.screen,
  occurredAt: r.at.toISOString(),
  userId: r.user_id,
  beforeLogin: r.before_login,
  signedInHere: r.signed_in_here,
});

const noOne = () => new NotFoundException('No one with this ID');
const badCursor = () => new BadRequestException('Unknown cursor');

const position = (r: any): Position => ({ at: r.at.toISOString(), received: r.received_at.toISOString(), seq: String(r.seq) });
const packPosition = (p: Position) => [p.at, p.received, p.seq];

/** toISOString throws on what isn't a time; years PostgreSQL can't read are refused too. */
function readInstant(v: string) {
  const time = new Date(v).toISOString();
  if (!/^[1-9]\d{3}-/.test(time)) throw badCursor();
  return time;
}

function readPosition(v: unknown): Position {
  const [at, received, seq] = v as string[];
  if (!/^\d{1,18}$/.test(seq)) throw badCursor();
  return { at: readInstant(at), received: readInstant(received), seq };
}

const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** A cursor is only ever one we made; anything else is a 400. */
function decode<T>(cursor: string, read: (parts: any[]) => T): T {
  try {
    return read(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
  } catch {
    throw badCursor();
  }
}

const readName = (v: unknown) => {
  if (v !== null && (typeof v !== 'string' || v.includes('\0'))) throw badCursor();
  return v as string | null;
};

const itemsCursor = (row: any, start: Position) =>
  encode([row.device_id, row.session_id, packPosition(start), packPosition(position(row))]);

const readItemsCursor = (cursor: string): ItemsCursor =>
  decode(cursor, ([device, session, start, last]) => ({
    device: readName(device),
    session: readName(session),
    start: readPosition(start),
    last: readPosition(last),
  }));

@Injectable()
export class JourneysService {
  constructor(private readonly db: Db) {}

  private async checkApp(appId: unknown, me: Me): Promise<string> {
    const { rowCount } = isUuid(appId)
      ? await this.db.query('SELECT 1 FROM apps WHERE id = $1 AND owner_id = $2', [appId, me.id])
      : { rowCount: 0 };
    if (!rowCount) throw new BadRequestException('Unknown appId');
    return appId as string;
  }

  /** The users a device was seen with: up to 20, and how many in all. */
  private async deviceUsers(appId: string, deviceId: string) {
    const { rows } = await this.db.query(
      `SELECT user_id, count(*) OVER ()::int AS total FROM identities WHERE app_id = $1 AND device_id = $2
      ORDER BY first_seen_at, user_id LIMIT 20`,
      [appId, deviceId],
    );
    return { users: rows.map((r) => r.user_id as string), count: (rows[0]?.total ?? 0) as number };
  }

  private async isKnown(appId: string, kind: Kind, id: string) {
    const sql =
      kind === 'user'
        ? `SELECT EXISTS (SELECT 1 FROM identities WHERE app_id = $1 AND user_id = $2)
            OR EXISTS (SELECT 1 FROM events WHERE app_id = $1 AND user_id = $2) AS known`
        : 'SELECT EXISTS (SELECT 1 FROM devices WHERE app_id = $1 AND device_id = $2) AS known';
    const { rows } = await this.db.query(sql, [appId, id]);
    return rows[0].known as boolean;
  }

  private async lastEventAt(appId: string, kind: Kind, id: string): Promise<string | null> {
    const latest = 'SELECT occurred_at FROM events WHERE app_id = $1 AND occurred_at >= $3';
    const sql =
      kind === 'device'
        ? `${latest} AND device_id = $2 AND user_id IS NULL ORDER BY occurred_at DESC LIMIT 1`
        : `(${latest} AND user_id = $2 ORDER BY occurred_at DESC LIMIT 1)
          UNION ALL
          SELECT e.occurred_at FROM identities i CROSS JOIN LATERAL (
            ${latest} AND device_id = i.device_id AND user_id IS NULL ORDER BY occurred_at DESC LIMIT 1
          ) e
          WHERE i.app_id = $1 AND i.user_id = $2 AND NOT EXISTS (
            SELECT 1 FROM identities o WHERE o.app_id = $1 AND o.device_id = i.device_id AND o.user_id <> $2)
          ORDER BY occurred_at DESC LIMIT 1`;
    const { rows } = await this.db.query(sql, [appId, id, earliestStart()]);
    return rows[0]?.occurred_at.toISOString() ?? null;
  }

  /** A user ID or a device ID, which may be the same text. */
  async find(query: Record<string, unknown>, me: Me) {
    const q = readParams(query, ['appId', 'id']);
    const id = readText(q.id, 'id');
    const appId = await this.checkApp(q.appId, me);
    const match = async (kind: Kind, personId: string, viaDevice: string | null, users: string[]) => ({
      kind,
      id: personId,
      lastEventAt: await this.lastEventAt(appId, kind, personId),
      viaDevice,
      users,
    });

    const matches = [];
    if (await this.isKnown(appId, 'user', id)) matches.push(await match('user', id, null, []));
    const { users, count } = await this.deviceUsers(appId, id);
    if (count === 1) {
      // Already listed when the same text is that user's ID.
      if (!matches.length || users[0] !== id) matches.push(await match('user', users[0], id, []));
    } else if (await this.isKnown(appId, 'device', id)) {
      matches.push(await match('device', id, null, users));
    }
    return { matches };
  }

  /** Checks the parameters that name a person; a device with one user is that user, not a person. */
  private async readPerson(query: Record<string, unknown>, me: Me, extra: string[] = []) {
    const q = readParams(query, ['appId', 'kind', 'id', ...extra]);
    const id = readText(q.id, 'id');
    const { kind } = q;
    if (kind !== 'user' && kind !== 'device') throw new BadRequestException('kind must be user or device');
    const appId = await this.checkApp(q.appId, me);
    const device = kind === 'device' ? await this.deviceUsers(appId, id) : { users: [], count: 0 };
    if (device.count === 1 || !(await this.isKnown(appId, kind, id))) throw noOne();
    return { appId, kind: kind as Kind, id, cursor: q.cursor, device, base: [appId, id, earliestStart()] };
  }

  async person(query: Record<string, unknown>, me: Me, gone: AbortSignal) {
    const { kind, id, device, base } = await this.readPerson(query, me);
    const { rows } = await this.db.report(personSql(kind), base, gone, PERSON_TOO_SLOW);
    const r = rows[0];
    return {
      kind,
      id,
      firstEventAt: (r.first?.toISOString() ?? null) as string | null,
      lastEventAt: (r.last?.toISOString() ?? null) as string | null,
      events: r.events as number,
      sessions: r.sessions as number,
      devices: r.devices as { id: string; platform: string | null; appVersion: string | null }[],
      deviceCount: r.device_count as number,
      users: device.users,
      userCount: device.count,
    };
  }

  async sessions(query: Record<string, unknown>, me: Me, gone: AbortSignal) {
    const { kind, base, cursor } = await this.readPerson(query, me, ['cursor']);
    const before = cursor === undefined ? undefined : decode(cursor, readPosition);
    const { sql, params } = sessionsSql(kind, base, before);
    const { rows } = await this.db.report(sql, params, gone, PERSON_TOO_SLOW);

    const bySession = new Map<number, any[]>();
    for (const r of rows) bySession.set(r.pos, [...(bySession.get(r.pos) ?? []), r]);
    const page = [...bySession.values()].slice(0, SESSIONS_PAGE);
    const sessions = page.map((items) => {
      const first = items[0];
      return {
        startedAt: first.at.toISOString() as string,
        endedAt: first.ended_at.toISOString() as string,
        events: first.events as number,
        platform: first.latest_platform as string | null,
        appVersion: first.latest_version as string | null,
        bySessionId: first.session_id !== null,
        items: items.map(toItem),
        more: first.events > ITEMS_PAGE ? itemsCursor(items[items.length - 1], position(first)) : null,
      };
    });
    const oldest = page.at(-1)?.[0];
    return { sessions, next: bySession.size > SESSIONS_PAGE && oldest ? encode(packPosition(position(oldest))) : null };
  }

  async sessionEvents(query: Record<string, unknown>, me: Me, gone: AbortSignal) {
    const { kind, base, cursor } = await this.readPerson(query, me, ['cursor']);
    if (cursor === undefined) throw badCursor();
    const at = readItemsCursor(cursor);
    const { sql, params } = sessionEventsSql(kind, base, at);
    const { rows } = await this.db.report(sql, params, gone, PERSON_TOO_SLOW);
    const page = rows.slice(0, ITEMS_PAGE);
    return {
      items: page.map(toItem),
      more: rows.length > ITEMS_PAGE ? itemsCursor(page[page.length - 1], at.start) : null,
    };
  }

  async paths(body: unknown, me: Me, gone: AbortSignal) {
    const fields = readObject(body, ['appId', 'start', 'range', 'depth'], 'body');
    const name = readText(fields.start, 'start');
    const range = fields.range === undefined ? { preset: 'last30' as const } : readRange(fields.range);
    const depth = fields.depth === undefined ? 4 : (fields.depth as number);
    if (!Number.isInteger(depth) || depth < 2 || depth > 6) throw new BadRequestException('depth must be from 2 to 6');
    const appId = await this.checkApp(fields.appId, me);
    const { from, to, clamped, start, end } = readDays(range);
    const { sql, params } = pathsSql(appId, name, start, end, depth);
    const { rows } = await this.db.report(sql, params, gone, PATHS_TOO_SLOW);
    const r = rows[0];
    const paths = r.paths as { events: string[]; stopped: boolean; people: number }[];
    return {
      from,
      to,
      clamped,
      started: r.started as number,
      stoppedAtOnce: r.stopped_at_once as number,
      lastEvent: r.last_event as { name: string; people: number } | null,
      paths,
      other: (r.started as number) - paths.reduce((n, p) => n + p.people, 0),
    };
  }
}
