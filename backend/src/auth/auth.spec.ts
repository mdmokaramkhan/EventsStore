import { LoginLimit } from './login-limit.js';
import { hashPassword, isGmail, normaliseEmail, verifyPassword } from './password.js';
import { sessionToken } from './session.js';

it('checks a password against its hash only', async () => {
  const stored = await hashPassword('correct horse');
  expect(await verifyPassword('correct horse', stored)).toBe(true);
  expect(await verifyPassword('correct Horse', stored)).toBe(false);
  expect(await verifyPassword('correct horse', null)).toBe(false);
});

it('accepts only Gmail addresses, lower-cased', () => {
  expect(isGmail(normaliseEmail('  A.B@GMail.com '))).toBe(true);
  for (const email of ['a@gmail.com.evil.io', '@gmail.com', 'a b@gmail.com', 'a@x@gmail.com']) expect(isGmail(email)).toBe(false);
});

it('stops after 10 tries for 15 minutes', () => {
  const limit = new LoginLimit();
  for (let i = 0; i < 10; i++) expect(limit.allow('k', 1000 + i)).toBe(true);
  expect(limit.allow('k', 2000)).toBe(false);
  expect(limit.allow('other', 2000)).toBe(true);
  expect(limit.allow('k', 1000 + 15 * 60_000 + 1)).toBe(true);
  limit.succeeded('k');
  expect(limit.allow('k', 3000)).toBe(true);
});

it('reads the session cookie among others', () => {
  expect(sessionToken('a=1; es_session=abc; b=2')).toBe('abc');
  expect(sessionToken('xes_session=abc')).toBeUndefined();
  expect(sessionToken(undefined)).toBeUndefined();
});
