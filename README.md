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

## Apps and keys

Events sent with a key belong to that app. Events sent without one belong to the **Default** app.

```
cd backend
npm run app:create -- "Shop app"              # prints the key once
npm run app:create -- "Shop app" --new-key    # replaces it; the old key stops working
```

Send it as the header `x-app-key: es_...`. A key only says where events go: there is no sign-in, so anyone who can reach port 4000 can read and delete.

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
| Method | Path | |
|---|---|---|
| POST | `/event` | store one event or a batch → `201` with the stored event, or an array |
| GET | `/event` | newest 500 |
| GET | `/event/search` | one page. Query: `appId`, `page`, `pageSize` (1-100, default 25), `sort` (`createdAt`/`occurredAt`), `order` (`asc`/`desc`), `from`, `to`, `search`, `filters` (URL-encoded JSON `[{"key","op","value"}]`; ops `contains`, `equals`, `not_equals`, `gt`, `lt`, `exists`) → `{ items, total, page, pageSize, stats: { total, last24h, latestAt } }` |
| GET | `/event/fields?appId=` | body fields in the newest 5,000 events → `{ sampled, fields: [{ key, count }] }` |
| GET | `/event/:id` | one event |
| GET | `/app` | apps → `[{ id, name, createdAt }]` |
| DELETE | `/event/:id` | delete one |
| DELETE | `/event?ids=a,b` | delete several → `{ deleted }` |
| DELETE | `/event` | clear all, including device and user ids → `{ deleted }` |
| DELETE | `/event?appId=` | the same, for one app |

A stored event:

```json
{ "id": "7b1f0c2e-5d1a-4c57-9a43-0f2b8f6e1d10", "createdAt": "2026-01-05T06:00:02.120Z",
  "body": { "eventId": "e-1001", "name": "checkout_started", "occurredAt": "2026-01-05T11:30:00+05:30",
            "deviceId": "device-001", "screen": "cart", "properties": { "amount": 49.99 } },
  "appId": "3f9a2d44-1c0b-4a6e-8d2e-5b7c9e0a1f23", "eventId": "e-1001", "name": "checkout_started",
  "occurredAt": "2026-01-05T06:00:00.000Z", "deviceId": "device-001", "userId": null, "sessionId": null,
  "platform": null, "appVersion": null, "screen": "cart", "properties": { "amount": 49.99 } }
```
