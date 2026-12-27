// npm run app:create -- "Shop app" [--new-key]
import { randomBytes, randomUUID } from 'node:crypto';
import { Db } from './db/db.service.js';
import { hashKey } from './events/event-format.js';

const args = process.argv.slice(2);
const newKey = args.includes('--new-key');
const name = args.filter((a) => a !== '--new-key').join(' ').trim();

if (!name || name.length > 200 || name === 'Default') {
  console.error('Usage: npm run app:create -- "Shop app" [--new-key]   (not "Default", which needs no key)');
  process.exit(1);
}

const db = new Db();
const key = `es_${randomBytes(24).toString('base64url')}`;
try {
  const { rows } = newKey
    ? await db.query('UPDATE apps SET key_hash = $2, revoked_at = NULL WHERE name = $1 RETURNING id', [name, hashKey(key)])
    : await db.query(
        'INSERT INTO apps (id, name, key_hash) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING RETURNING id',
        [randomUUID(), name, hashKey(key)],
      );
  if (rows[0]) {
    console.log(`App:    ${name}\nApp id: ${rows[0].id}\nKey:    ${key}\nThe key is shown only now. Keep it somewhere safe.`);
  } else {
    console.error(newKey ? `No app is called "${name}".` : `"${name}" already exists. Add --new-key to replace its key.`);
    process.exitCode = 1;
  }
} catch (err: any) {
  console.error(`Could not save the app: ${err.message}. Is PostgreSQL running, and DATABASE_URL right?`);
  process.exitCode = 1;
} finally {
  await db.onModuleDestroy();
}
