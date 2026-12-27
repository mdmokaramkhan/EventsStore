import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Db } from '../db/db.service.js';
import { isUuid } from '../events/search-query.js';
import { ADMIN_ID } from './access.js';
import { hashPassword, isGmail, normaliseEmail, readPassword } from './password.js';

export interface User {
  id: string;
  email: string;
  isAdmin: boolean;
  disabled: boolean;
  appCount: number;
  createdAt: string;
}

const SELECT = `SELECT u.id, u.email, u.is_admin, u.disabled_at, u.created_at,
  (SELECT count(*)::int FROM apps a WHERE a.owner_id = u.id) AS app_count FROM users u`;

const toUser = (r: any): User => ({
  id: r.id,
  email: r.email,
  isAdmin: r.is_admin,
  disabled: r.disabled_at !== null,
  appCount: r.app_count,
  createdAt: r.created_at.toISOString(),
});

const notFound = () => new NotFoundException('User not found');

@Injectable()
export class UsersService {
  constructor(private readonly db: Db) {}

  async list(): Promise<User[]> {
    const { rows } = await this.db.query(`${SELECT} ORDER BY u.is_admin DESC, u.email`);
    return rows.map(toUser);
  }

  private async one(id: string): Promise<User> {
    const { rows } = await this.db.query(`${SELECT} WHERE u.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    return toUser(rows[0]);
  }

  async create(email: unknown, password: unknown): Promise<User> {
    const name = typeof email === 'string' ? normaliseEmail(email) : '';
    if (!isGmail(name)) throw new BadRequestException('Enter a Gmail address');
    const hash = await hashPassword(readPassword(password));
    const { rows } = await this.db.query(
      'INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING id',
      [randomUUID(), name, hash],
    );
    if (!rows[0]) throw new ConflictException('A user with this email already exists.');
    return this.one(rows[0].id);
  }

  /** The admin's password and access come from the settings, never from here. */
  private checkTarget(id: string) {
    if (id === ADMIN_ID) throw new BadRequestException("The admin can't be changed here");
    if (!isUuid(id)) throw notFound();
  }

  async setPassword(id: string, password: unknown) {
    this.checkTarget(id);
    const hash = await hashPassword(readPassword(password));
    const { rowCount } = await this.db.query(
      'WITH ended AS (DELETE FROM sessions WHERE user_id = $1) UPDATE users SET password_hash = $2 WHERE id = $1',
      [id, hash],
    );
    if (!rowCount) throw notFound();
  }

  async removeAccess(id: string): Promise<User> {
    this.checkTarget(id);
    await this.db.query(
      `WITH ended AS (DELETE FROM sessions WHERE user_id = $1)
      UPDATE users SET disabled_at = coalesce(disabled_at, now()) WHERE id = $1`,
      [id],
    );
    return this.one(id);
  }

  async restoreAccess(id: string): Promise<User> {
    if (!isUuid(id)) throw notFound();
    await this.db.query('UPDATE users SET disabled_at = NULL WHERE id = $1', [id]);
    return this.one(id);
  }
}
