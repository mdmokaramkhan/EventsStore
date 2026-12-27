import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Me } from '../auth/access.js';
import { Db } from '../db/db.service.js';
import { isUuid, readParams } from '../events/search-query.js';
import { readDays, readObject, readSettings, readText, SETTING_FIELDS, type FunnelSettings } from './funnel-settings.js';
import { DROPPED_PAGE, droppedSql, runSql, type Cursor } from './funnel-sql.js';

export interface Funnel extends FunnelSettings {
  id: string;
  name: string;
  appId: string;
  appName: string;
  updatedAt: string;
}

// The owner is read through the app, so an assigned app takes its funnels with it.
const SELECT = `SELECT f.id, f.name, f.app_id, f.settings, f.updated_at, a.name AS app_name
  FROM funnels f JOIN apps a ON a.id = f.app_id AND a.owner_id = $1`;

const toFunnel = (r: any): Funnel => ({
  id: r.id,
  name: r.name,
  appId: r.app_id,
  appName: r.app_name,
  steps: r.settings.steps,
  range: r.settings.range,
  window: r.settings.window,
  split: r.settings.split,
  updatedAt: r.updated_at.toISOString(),
});

const notFound = () => new NotFoundException('Funnel not found');

const readName = (v: unknown) => readText(typeof v === 'string' ? v.trim() : v, 'name');

const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify([c.at, c.kind, c.id])).toString('base64url');

function readCursor(v: unknown): Cursor | undefined {
  if (v === undefined || v === null) return undefined;
  try {
    const [at, kind, id] = JSON.parse(Buffer.from(String(v), 'base64url').toString());
    if (typeof kind === 'string' && typeof id === 'string' && !`${kind}${id}`.includes('\0')) {
      return { at: new Date(at).toISOString(), kind, id };
    }
  } catch {
    // Falls through to the 400 below.
  }
  throw new BadRequestException('Unknown cursor');
}

@Injectable()
export class FunnelsService {
  constructor(private readonly db: Db) {}

  private async ownedApp(appId: unknown, me: Me): Promise<{ id: string; name: string } | undefined> {
    if (!isUuid(appId)) return undefined;
    const { rows } = await this.db.query('SELECT id, name FROM apps WHERE id = $1 AND owner_id = $2', [appId, me.id]);
    return rows[0];
  }

  /** For an app id in a body. */
  private async checkBodyApp(appId: unknown, me: Me) {
    const app = await this.ownedApp(appId, me);
    if (!app) throw new BadRequestException('Unknown appId');
    return app;
  }

  /** For an app id in the path. */
  private async checkPathApp(appId: string, me: Me) {
    if (!(await this.ownedApp(appId, me))) throw new NotFoundException('App not found');
  }

  async list(me: Me): Promise<Funnel[]> {
    const { rows } = await this.db.query(`${SELECT} ORDER BY f.updated_at DESC, f.id`, [me.id]);
    return rows.map(toFunnel);
  }

  async get(id: string, me: Me): Promise<Funnel> {
    const { rows } = isUuid(id) ? await this.db.query(`${SELECT} WHERE f.id = $2`, [me.id, id]) : { rows: [] };
    if (!rows[0]) throw notFound();
    return toFunnel(rows[0]);
  }

  private async saving<T>(name: string, save: Promise<T>): Promise<T> {
    try {
      return await save;
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;
      throw new ConflictException(`This app already has a funnel called "${name}".`);
    }
  }

  async create(body: unknown, me: Me): Promise<Funnel> {
    const fields = readObject(body, ['name', 'appId', ...SETTING_FIELDS], 'body');
    const name = readName(fields.name);
    const settings = readSettings(fields);
    const app = await this.checkBodyApp(fields.appId, me);
    const id = randomUUID();
    await this.saving(
      name,
      this.db.query('INSERT INTO funnels (id, app_id, name, settings) VALUES ($1, $2, $3, $4)', [id, app.id, name, settings]),
    );
    return this.get(id, me);
  }

  async update(id: string, body: unknown, me: Me): Promise<Funnel> {
    const current = await this.get(id, me);
    const fields = readObject(body, ['name', 'appId', ...SETTING_FIELDS], 'body');
    if (fields.appId !== undefined && fields.appId !== current.appId) {
      throw new BadRequestException("A funnel's app can't be changed");
    }
    const name = readName(fields.name);
    const { rowCount } = await this.saving(
      name,
      this.db.query(
        `UPDATE funnels f SET name = $3, settings = $4, updated_at = now() FROM apps a
        WHERE f.id = $1 AND a.id = f.app_id AND a.owner_id = $2`,
        [id, me.id, name, readSettings(fields)],
      ),
    );
    if (!rowCount) throw notFound();
    return this.get(id, me);
  }

  async remove(id: string, me: Me) {
    const { rowCount } = isUuid(id)
      ? await this.db.query('DELETE FROM funnels f USING apps a WHERE f.id = $1 AND a.id = f.app_id AND a.owner_id = $2', [
          id,
          me.id,
        ])
      : { rowCount: 0 };
    if (!rowCount) throw notFound();
  }

  async run(body: unknown, me: Me, gone: AbortSignal) {
    const fields = readObject(body, ['appId', ...SETTING_FIELDS], 'body');
    const settings = readSettings(fields);
    const app = await this.checkBodyApp(fields.appId, me);
    const { from, to, clamped, start, end } = readDays(settings.range);
    const { sql, params } = runSql(app.id, settings, start, end);
    const { rows } = await this.db.report(sql, params, gone);

    const total = settings.steps.map(() => 0);
    const groups = new Map<string, { kind: string; value: string | null; people: number[] }>();
    for (const r of rows) {
      const key = JSON.stringify([r.kind, r.value]);
      const group = groups.get(key) ?? { kind: r.kind, value: r.value, people: settings.steps.map(() => 0) };
      groups.set(key, group);
      // Someone who reached step 3 also counts for steps 1 and 2.
      for (let i = 0; i < r.reached; i++) {
        group.people[i] += r.n;
        total[i] += r.n;
      }
    }
    return {
      from,
      to,
      clamped,
      steps: settings.steps.map((name, i) => ({ name, people: total[i] })),
      groups: settings.split ? [...groups.values()] : null,
    };
  }

  async dropped(body: unknown, me: Me, gone: AbortSignal) {
    const fields = readObject(body, ['appId', 'step', 'cursor', ...SETTING_FIELDS], 'body');
    const settings = readSettings(fields);
    const step = fields.step as number;
    if (!Number.isInteger(step) || step < 2 || step > settings.steps.length) {
      throw new BadRequestException(`step must be from 2 to ${settings.steps.length}`);
    }
    const cursor = readCursor(fields.cursor);
    const app = await this.checkBodyApp(fields.appId, me);
    const { start, end } = readDays(settings.range);
    const { sql, params } = droppedSql(app.id, settings, start, end, step, cursor);
    const { rows } = await this.db.report(sql, params, gone);

    const found = rows.filter((r) => r.pid !== null);
    const people = found.slice(0, DROPPED_PAGE).map((r) => ({
      id: r.pid as string,
      kind: r.kind as 'user' | 'device',
      reachedAt: r.at.toISOString() as string,
      platform: r.platform as string | null,
    }));
    const last = people.at(-1);
    return {
      total: rows[0].total as number,
      people,
      next: found.length > DROPPED_PAGE && last ? encodeCursor({ at: last.reachedAt, kind: last.kind, id: last.id }) : null,
    };
  }

  /** Event names since the earliest day a funnel can use, most frequent first. */
  async eventNames(appId: string, me: Me, gone: AbortSignal) {
    await this.checkPathApp(appId, me);
    const { start } = readDays({ preset: 'last90' }, Date.now() - 86_400_000);
    // Reads every event of the last 90 days, so it runs like a report.
    const { rows } = await this.db.report(
      `SELECT name, count(*)::int AS count FROM events WHERE app_id = $1 AND occurred_at >= $2
      GROUP BY name ORDER BY count(*) DESC, name COLLATE "C" LIMIT 1000`,
      [appId, start],
      gone,
    );
    return rows as { name: string; count: number }[];
  }

  /** Top-level property keys a funnel can be split by, from the newest 5,000 events of one name. */
  async properties(appId: string, query: Record<string, unknown>, me: Me) {
    const event = readText(readParams(query, ['event']).event, 'event');
    await this.checkPathApp(appId, me);
    const { rows } = await this.db.query(
      `WITH s AS (
        SELECT properties FROM events WHERE app_id = $1 AND name = $2 ORDER BY occurred_at DESC LIMIT 5000
      )
      SELECT (SELECT count(*)::int FROM s) AS sampled,
        (SELECT coalesce(json_agg(x), '[]') FROM (
          SELECT p.key, count(*)::int AS count FROM s, jsonb_each(s.properties) p
          WHERE jsonb_typeof(p.value) IN ('string', 'number', 'boolean')
          GROUP BY p.key ORDER BY count(*) DESC, p.key COLLATE "C"
        ) x) AS keys`,
      [appId, event],
    );
    return rows[0] as { sampled: number; keys: { key: string; count: number }[] };
  }
}
