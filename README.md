# EventsStore

NestJS backend (port 4000) stores events in PostgreSQL; Next.js + shadcn frontend (port 4002) shows them.

```
npm run install:all   # once
npm run dev           # runs both (set up PostgreSQL first)
```

## Database

Pick one. The backend creates its tables when it starts. If the database is down, the backend still starts and answers `503`.

**Homebrew**

```
brew install postgresql@18
brew services start postgresql@18
"$(brew --prefix postgresql@18)/bin/createdb" eventsstore
```

No setting is needed: the default is `postgresql://localhost:5432/eventsstore`.

Remove it, **with all stored events**. The `rm -rf` line deletes **every database** on that PostgreSQL, including ones other projects made, not only `eventsstore`:

```
brew services stop postgresql@18
brew uninstall postgresql@18
rm -rf "$(brew --prefix)/var/postgresql@18"
```

**Docker**

```
docker run -d --name eventsstore-db -e POSTGRES_PASSWORD=eventsstore -e POSTGRES_DB=eventsstore \
  -p 127.0.0.1:5432:5432 -v eventsstore-data:/var/lib/postgresql postgres:18-alpine
```

Put this line in `backend/.env.local` (gitignored):

```
DATABASE_URL=postgresql://postgres:eventsstore@127.0.0.1:5432/eventsstore
```

After a restart of Docker: `docker start eventsstore-db`. Remove it, **with all stored events**:

```
docker rm -f eventsstore-db
docker volume rm eventsstore-data
docker rmi postgres:18-alpine
```

## Sign-in

Add these to `backend/.env.local` (gitignored), then restart the backend:

| Setting | |
|---|---|
| `ADMIN_EMAIL` | needed: the admin's Gmail address |
| `ADMIN_PASSWORD` | needed: 8-200 characters; put it in quotes if it has `#` |
| `DASHBOARD_ORIGIN` | optional, default `http://localhost:4002` |
| `COOKIE_SECURE` | optional, `true` only behind https |

Until the first two are set the admin can't sign in; events are still collected. Changing the password signs the admin out everywhere.

The admin creates users in the dashboard. Each person sees and deletes only the events of their own apps; the admin also manages all apps and their keys. A sign-in lasts 7 days. Ten wrong tries for one email from one address in 15 minutes block further tries until the time passes.

Open the dashboard and the API under the **same hostname** (`localhost` with `localhost`, not `127.0.0.1`), or the browser does not send the sign-in cookie. Over plain http on a network, passwords and cookies can be read in transit, so use https when hosting.

## Back up before upgrading

The backend changes the database itself when it starts. No rows are removed. Save a copy first.

```
# Homebrew
"$(brew --prefix postgresql@18)/bin/pg_dump" eventsstore > ~/eventsstore-before-es002.sql
# Docker
docker exec eventsstore-db pg_dump -U postgres eventsstore > ~/eventsstore-before-es002.sql
```

### Restore a backup

> **Warning:** `dropdb` permanently deletes everything now in `eventsstore`, including events received after the backup was made. Check that the backup file exists and is not empty first (`ls -lh ~/eventsstore-before-es002.sql`), and back up the current data under another file name if you may want it.

Stop the backend (`npm run dev`) first, then run the lines for your setup one at a time. Stop if one fails.

```
# Homebrew
"$(brew --prefix postgresql@18)/bin/dropdb" eventsstore
"$(brew --prefix postgresql@18)/bin/createdb" eventsstore
"$(brew --prefix postgresql@18)/bin/psql" -v ON_ERROR_STOP=1 eventsstore < ~/eventsstore-before-es002.sql

# Docker
docker exec eventsstore-db dropdb -U postgres eventsstore
docker exec eventsstore-db createdb -U postgres eventsstore
docker exec -i eventsstore-db psql -U postgres -v ON_ERROR_STOP=1 eventsstore < ~/eventsstore-before-es002.sql
```

The next start of this version upgrades the restored database again. To stay on the data as it was before the upgrade, start the older version of the code.

## Apps and keys

Events sent with a key belong to that app. Events sent without one belong to the **Default** app, which belongs to the admin.

Create apps and keys on the dashboard's Apps page. From the terminal you can also manage the **admin's** apps only:

```
cd backend
npm run app:create -- "Shop app"              # prints the key once
npm run app:create -- "Shop app" --new-key    # replaces it; the old key stops working
```

Send it as the header `x-app-key: es_...`. A key only says where events go; it can't read or delete. Sending without a key stays open to anyone who can reach port 4000.

## Sending events

`POST /event` takes one JSON object, a JSON array, or `{ "batch_id": "...", "events": [...] }` (the other top-level fields are copied into every item, except `eventId`). Max 1 MB.

With a key, each event needs:

| Field | |
|---|---|
| `eventId` | text, 1-200, unique per app |
| `name` | text, 1-200 |
| `occurredAt` | ISO 8601 with `Z` or an offset |
| `deviceId`, `userId` | at least one, 1-200 |
| `sessionId`, `platform`, `appVersion`, `screen` | optional, 1-200 |
| `properties` | optional object |

Max 500 events per request with a key. Without a key, any non-empty JSON is accepted and these fields are read where they exist.

The same `eventId` in the same app is stored once; a resend returns the first stored event. One bad event rejects the whole request:

```json
{ "statusCode": 400, "error": "Bad Request", "message": "1 invalid event",
  "errors": [{ "index": 1, "field": "name", "message": "name is required" }] }
```

Also: `401` bad key, `413` over 1 MB, `503` database unreachable (resend later with the same `eventId`).

Events are deleted 90 days after they arrive. Device and user ids are kept.

## API

Every route needs a sign-in except `POST /event`, `POST /auth/login` and `POST /auth/logout`. Every `POST`, `PUT` and `DELETE` except `POST /event` also needs the header `Origin` equal to `DASHBOARD_ORIGIN`, or it answers `403`. "Mine" means events of apps you own.

| Method | Path | |
|---|---|---|
| POST | `/event` | **no sign-in**: store one event or a batch → `201` with the stored event, or an array |
| POST | `/auth/login` | `{ email, password }` → `{ id, email, isAdmin }` and the cookie `es_session`; `401` wrong, `429` too many tries |
| POST | `/auth/logout` | ends this sign-in → `204` |
| GET | `/auth/me` | `{ id, email, isAdmin }`, or `401` |
| GET | `/event` | my newest 500 |
| GET | `/event/search` | one page of mine. Query: `appId`, `page`, `pageSize` (1-100, default 25), `sort` (`createdAt`/`occurredAt`), `order` (`asc`/`desc`), `from`, `to`, `search`, `filters` (URL-encoded JSON `[{"key","op","value"}]`; ops `contains`, `equals`, `not_equals`, `gt`, `lt`, `exists`) → `{ items, total, page, pageSize, stats: { total, last24h, latestAt } }` |
| GET | `/event/fields?appId=` | body fields in my newest 5,000 events → `{ sampled, fields: [{ key, count }] }` |
| GET | `/event/:id` | one event |
| POST | `/event/delete` | `{ ids }`, 1-10,000 → `{ deleted }`; ids that aren't mine are skipped |
| DELETE | `/event/:id` | delete one |
| DELETE | `/event?ids=a,b` | delete several → `{ deleted }` |
| DELETE | `/event` | clear all of mine, including device and user ids → `{ deleted }` |
| DELETE | `/event?appId=` | the same, for one app |
| GET | `/app` | my apps (admin: all) → `[{ id, name, createdAt, key, ownerId, ownerEmail, mine }]` |
| POST | `/app` | `{ name }` → `201 { app, key }`; `409` name taken |
| POST | `/app/:id/key` | owner or admin: new key → `{ app, key }`; the old one stops |
| POST | `/app/:id/revoke` | owner or admin: stop the key → the app |
| PUT | `/app/:id/owner` | admin: `{ ownerId }` → the app; its events go with it |
| POST | `/app/:id/event` | owner: send events from the dashboard, read like `POST /event` without a key |
| GET | `/user` | admin: `[{ id, email, isAdmin, disabled, appCount, createdAt }]` |
| POST | `/user` | admin: `{ email, password }` (Gmail) → `201` the user; `409` email taken |
| PUT | `/user/:id/password` | admin: `{ password }` → `204`, signs them out |
| POST | `/user/:id/remove-access` | admin: block and sign out; apps, events and keys stay |
| POST | `/user/:id/restore-access` | admin: allow sign-in again |
| GET | `/funnel` | my saved funnels, newest change first → `[{ id, name, appId, appName, updatedAt, steps, range, window, split }]` |
| GET | `/funnel/:id` | one funnel |
| POST | `/funnel` | `{ name, appId, steps, range, window, split }` → `201` the funnel; `409` name taken in this app |
| PUT | `/funnel/:id` | `{ name, steps, range, window, split }` → the funnel; the app can't change |
| DELETE | `/funnel/:id` | `204` |
| POST | `/funnel/run` | `{ appId, steps, range, window, split }` → `{ from, to, clamped, steps: [{ name, people }], groups }`; saves nothing |
| POST | `/funnel/dropped` | the same plus `step` (the step not reached) and `cursor` → `{ total, people: [{ id, kind, reachedAt, platform }], next }`, 100 a page |
| GET | `/app/:id/event-names` | event names of the last 90 days → `[{ name, count }]`, at most 1,000 |
| GET | `/app/:id/properties?event=` | property keys of the newest 5,000 events of that name → `{ sampled, keys: [{ key, count }] }` |
| GET | `/journey/find?appId=&id=` | a user ID or device ID → `{ matches: [{ kind, id, lastEventAt, viaDevice, users }] }` |
| GET | `/journey/person?appId=&kind=&id=` | `kind` is `user` or `device` → `{ kind, id, firstEventAt, lastEventAt, events, sessions, devices, deviceCount, users, userCount }`; `404` |
| GET | `/journey/sessions?appId=&kind=&id=&cursor=` | 10 sessions, newest first, each with its oldest 100 events → `{ sessions, next }`; `404` |
| GET | `/journey/session-events?appId=&kind=&id=&cursor=` | the next 100 events of a session, `cursor` = its `more` → `{ items, more }` |
| POST | `/journey/paths` | `{ appId, start, range, depth }` (`depth` 2-6, default 4; `range` default `last30`) → `{ from, to, clamped, started, stoppedAtOnce, lastEvent, paths, other }` |

### Funnels

- `steps`: 2-8 event names. `window`: `{ "value": 1, "unit": "days" }`, 1 minute to 90 days. `split`: `null`, `{ "by": "platform" }`, `{ "by": "appVersion" }` or `{ "by": "property", "key": "source" }`.
- `range`: `{ "preset": "last7" | "last30" | "last90" }` or `{ "preset": "custom", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }`. Days are India time; nothing older than 90 days counts.
- A person is the `userId`. An event with only a `deviceId` belongs to the user of that device when exactly one user was ever seen on it, otherwise to the device.
- A funnel too large to calculate in 30 seconds answers `422`; try fewer days.

### Journeys and paths

- A person is found the same way as in funnels. A device with exactly one user is that user.
- A session is one `sessionId` on one device (a 24-hour quiet gap starts a new one), or, without a `sessionId`, events on one device less than 30 minutes apart.
- Paths follow each person from their first `start` event to the end of that session, at most 24 hours. The same name in a row counts once; the 10 most common paths are listed.
- Only events of the last 90 days. Like funnels, these answer `422` when 30 seconds are not enough.

A stored event:

```json
{ "id": "7b1f0c2e-5d1a-4c57-9a43-0f2b8f6e1d10", "createdAt": "2026-01-05T06:00:02.120Z",
  "body": { "eventId": "e-1001", "name": "checkout_started", "occurredAt": "2026-01-05T11:30:00+05:30",
            "deviceId": "device-001", "screen": "cart", "properties": { "amount": 49.99 } },
  "appId": "3f9a2d44-1c0b-4a6e-8d2e-5b7c9e0a1f23", "eventId": "e-1001", "name": "checkout_started",
  "occurredAt": "2026-01-05T06:00:00.000Z", "deviceId": "device-001", "userId": null, "sessionId": null,
  "platform": null, "appVersion": null, "screen": "cart", "properties": { "amount": 49.99 } }
```
