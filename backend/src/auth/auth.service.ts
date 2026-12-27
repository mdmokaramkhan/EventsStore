import { BadRequestException, HttpException, Injectable, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Db } from '../db/db.service.js';
import { hashKey } from '../events/event-format.js';
import { ADMIN_ID, type Me } from './access.js';
import { LoginLimit } from './login-limit.js';
import { hashPassword, isGmail, isPassword, normaliseEmail, verifyPassword } from './password.js';

export const SESSION_MS = 7 * 24 * 60 * 60_000;
const WRONG = 'Wrong email or password.';

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger('Auth');
  private readonly limit = new LoginLimit();
  private admin?: Promise<void>;

  constructor(private readonly db: Db) {}

  onModuleInit() {
    // If the database is down, the next request that needs a session tries again.
    this.adminReady().catch(() => this.logger.warn('admin_sync failed, will retry'));
  }

  /** The admin's settings are copied to the database once per start, before any session is trusted. */
  adminReady(): Promise<void> {
    this.admin ??= this.copyAdmin().catch((err) => {
      this.admin = undefined;
      throw err;
    });
    return this.admin;
  }

  private async copyAdmin() {
    const email = normaliseEmail(process.env.ADMIN_EMAIL ?? '');
    const password = process.env.ADMIN_PASSWORD;
    const { rows } = await this.db.query('SELECT email, password_hash FROM users WHERE id = $1', [ADMIN_ID]);
    const admin = rows[0];

    if (!isGmail(email) || !isPassword(password)) {
      const setting = isGmail(email) ? 'ADMIN_PASSWORD' : 'ADMIN_EMAIL';
      this.logger.warn(`${setting} is missing or not valid: the admin can't sign in`);
      await this.db.query(
        'WITH ended AS (DELETE FROM sessions WHERE user_id = $1) UPDATE users SET password_hash = NULL WHERE id = $1',
        [ADMIN_ID],
      );
      return;
    }

    const taken = await this.db.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [email, ADMIN_ID]);
    if (taken.rowCount) {
      this.logger.warn('ADMIN_EMAIL belongs to a user: the admin was not changed');
      return;
    }
    const samePassword = await verifyPassword(password, admin.password_hash);
    if (samePassword && admin.email === email) return;
    await this.db.query(
      `WITH ended AS (DELETE FROM sessions WHERE user_id = $1 AND $4)
      UPDATE users SET email = $2, password_hash = $3 WHERE id = $1`,
      [ADMIN_ID, email, samePassword ? admin.password_hash : await hashPassword(password), !samePassword],
    );
  }

  async login(email: unknown, password: unknown, address: string): Promise<{ me: Me; token: string }> {
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      throw new BadRequestException('Enter your email and password');
    }
    const name = normaliseEmail(email);
    // Longer than any stored value, so there is nothing to look up or hash.
    if (name.length > 254 || password.length > 200 || name.includes('\0')) throw new UnauthorizedException(WRONG);

    await this.adminReady();
    const { rows } = await this.db.query(
      'SELECT id, email, is_admin, password_hash, disabled_at FROM users WHERE email = $1',
      [name],
    );
    const user = rows[0];
    const key = `${address}|${name}`;
    if (!this.limit.allow(key)) {
      throw new HttpException(
        { statusCode: 429, error: 'Too Many Requests', message: 'Too many tries. Wait 15 minutes.' },
        429,
      );
    }
    const correct = await verifyPassword(password, user?.password_hash ?? null);
    if (!correct || user.disabled_at) throw new UnauthorizedException(WRONG);

    const token = randomBytes(32).toString('base64url');
    // Nothing is inserted if access was removed or the password changed while it was being checked.
    const session = await this.db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
      SELECT $1, id, $3 FROM users WHERE id = $2 AND password_hash = $4 AND disabled_at IS NULL`,
      [hashKey(token), user.id, new Date(Date.now() + SESSION_MS).toISOString(), user.password_hash],
    );
    if (!session.rowCount) throw new UnauthorizedException(WRONG);
    this.limit.succeeded(key);
    return { me: { id: user.id, email: user.email, isAdmin: user.is_admin }, token };
  }

  async userFor(token: string | undefined): Promise<Me> {
    if (token) {
      await this.adminReady();
      const { rows } = await this.db.query(
        `SELECT u.id, u.email, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
        [hashKey(token)],
      );
      if (rows[0]) return { id: rows[0].id, email: rows[0].email, isAdmin: rows[0].is_admin };
    }
    throw new UnauthorizedException('Sign in required');
  }

  async logout(token: string | undefined) {
    if (token) await this.db.query('DELETE FROM sessions WHERE token_hash = $1', [hashKey(token)]);
  }
}
