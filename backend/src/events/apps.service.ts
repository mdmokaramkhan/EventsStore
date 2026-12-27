import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Me } from '../auth/access.js';
import { Db } from '../db/db.service.js';
import { hashKey } from './event-format.js';
import { isUuid } from './search-query.js';

export const DEFAULT_APP = '00000000-0000-0000-0000-000000000000';

export interface App {
  id: string;
  name: string;
  createdAt: string;
  key: 'active' | 'revoked' | 'none';
  ownerId: string;
  ownerEmail: string;
  mine: boolean;
}

export const newKey = () => `es_${randomBytes(24).toString('base64url')}`;

const SELECT = `SELECT a.id, a.name, a.created_at, a.key_hash IS NOT NULL AS has_key, a.revoked_at, a.owner_id, u.email
  FROM apps a JOIN users u ON u.id = a.owner_id`;

const toApp = (r: any, me: Me): App => ({
  id: r.id,
  name: r.name,
  createdAt: r.created_at.toISOString(),
  key: !r.has_key ? 'none' : r.revoked_at ? 'revoked' : 'active',
  ownerId: r.owner_id,
  ownerEmail: r.email,
  mine: r.owner_id === me.id,
});

const notFound = () => new NotFoundException('App not found');

@Injectable()
export class AppsService {
  constructor(private readonly db: Db) {}

  /** The admin gets every app, a user their own. Never returns keys. */
  async list(me: Me): Promise<App[]> {
    const { rows } = await this.db.query(
      `${SELECT} WHERE $2 OR a.owner_id = $1 ORDER BY (a.id = $3) DESC, a.name, u.email`,
      [me.id, me.isAdmin, DEFAULT_APP],
    );
    return rows.map((r) => toApp(r, me));
  }

  private async one(id: string, me: Me): Promise<App> {
    const { rows } = await this.db.query(`${SELECT} WHERE a.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    return toApp(rows[0], me);
  }

  /** For the dashboard's "New event": the owner only, not even the admin. */
  async checkOwner(id: string, me: Me) {
    const { rowCount } = isUuid(id)
      ? await this.db.query('SELECT 1 FROM apps WHERE id = $1 AND owner_id = $2', [id, me.id])
      : { rowCount: 0 };
    if (!rowCount) throw notFound();
  }

  async create(name: unknown, me: Me) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed || trimmed.length > 200 || trimmed.includes('\0')) throw new BadRequestException('Name must be 1-200 characters');
    if (trimmed === 'Default') throw new BadRequestException('"Default" is taken by the app for events without a key');
    const key = newKey();
    const { rows } = await this.db.query(
      'INSERT INTO apps (id, name, key_hash, owner_id) VALUES ($1, $2, $3, $4) ON CONFLICT (owner_id, name) DO NOTHING RETURNING id',
      [randomUUID(), trimmed, hashKey(key), me.id],
    );
    if (!rows[0]) throw new ConflictException(`You already have an app called "${trimmed}".`);
    return { app: await this.one(rows[0].id, me), key };
  }

  /** Changes one app's key, if it is mine or I am the admin. Default has none to change. */
  private async changeKey(id: string, me: Me, set: string, params: unknown[] = []) {
    if (!isUuid(id)) throw notFound();
    const { rowCount } = await this.db.query(
      `UPDATE apps SET ${set} WHERE id = $1 AND id <> $2 AND ($3 OR owner_id = $4)`,
      [id, DEFAULT_APP, me.isAdmin, me.id, ...params],
    );
    if (rowCount) return;
    if (id === DEFAULT_APP && me.isAdmin) throw new BadRequestException('The Default app has no key');
    throw notFound();
  }

  async replaceKey(id: string, me: Me) {
    const key = newKey();
    await this.changeKey(id, me, 'key_hash = $5, revoked_at = NULL', [hashKey(key)]);
    return { app: await this.one(id, me), key };
  }

  async revokeKey(id: string, me: Me): Promise<App> {
    await this.changeKey(id, me, 'revoked_at = coalesce(revoked_at, now())');
    return this.one(id, me);
  }

  /** Admin only. Events, devices and identities belong to the app, so they go with it. */
  async assign(id: string, ownerId: unknown, me: Me): Promise<App> {
    if (!isUuid(id)) throw notFound();
    const app = await this.one(id, me);
    if (id === DEFAULT_APP) throw new BadRequestException("The Default app can't be assigned");
    const { rows } = isUuid(ownerId)
      ? await this.db.query('SELECT email FROM users WHERE id = $1 AND disabled_at IS NULL', [ownerId])
      : { rows: [] };
    if (!rows[0]) throw new BadRequestException('Unknown owner');
    try {
      await this.db.query('UPDATE apps SET owner_id = $2 WHERE id = $1', [id, ownerId]);
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;
      throw new ConflictException(`${rows[0].email} already has an app called "${app.name}".`);
    }
    return this.one(id, me);
  }
}
