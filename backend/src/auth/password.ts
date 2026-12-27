import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

const OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// Checked when there is no password, so a wrong email takes as long as a wrong password.
const NOBODY = `${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(64).toString('base64')}`;

export const normaliseEmail = (email: string) => email.trim().toLowerCase();
export const isGmail = (email: string) => email.length <= 254 && /^[^\s@\0]+@gmail\.com$/.test(email);
export const isPassword = (v: unknown): v is string => typeof v === 'string' && v.length >= 8 && v.length <= 200;

export function readPassword(v: unknown): string {
  if (!isPassword(v)) throw new BadRequestException('Password must be 8-200 characters');
  return v;
}

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, OPTIONS, (err, key) => (err ? reject(err) : resolve(key)));
  });

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string | null) {
  const [salt, hash] = (stored ?? NOBODY).split(':').map((part) => Buffer.from(part, 'base64'));
  const matches = timingSafeEqual(await derive(password, salt), hash);
  return stored !== null && matches;
}
