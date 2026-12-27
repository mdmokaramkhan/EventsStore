/**
 * Run at start, as one transaction. Every statement must be safe to run again.
 * es_flatten mirrors `flatten` in frontend/src/lib/events.ts.
 */
export const SCHEMA = String.raw`
SELECT pg_advisory_xact_lock(hashtext('eventsstore-schema'));

CREATE TABLE IF NOT EXISTS apps (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  key_hash text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
INSERT INTO apps (id, name) VALUES ('00000000-0000-0000-0000-000000000000', 'Default') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE,
  app_id uuid NOT NULL REFERENCES apps (id),
  event_id text NOT NULL,
  name text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  device_id text,
  user_id text,
  session_id text,
  platform text,
  app_version text,
  screen text,
  properties jsonb NOT NULL,
  body json NOT NULL,
  UNIQUE (app_id, event_id)
);
CREATE INDEX IF NOT EXISTS events_received ON events (received_at, seq);
CREATE INDEX IF NOT EXISTS events_app_received ON events (app_id, received_at, seq);
CREATE INDEX IF NOT EXISTS events_app_occurred ON events (app_id, occurred_at, seq);
CREATE INDEX IF NOT EXISTS events_app_name ON events (app_id, name, occurred_at);
CREATE INDEX IF NOT EXISTS events_app_user ON events (app_id, user_id, occurred_at);
CREATE INDEX IF NOT EXISTS events_app_device ON events (app_id, device_id, occurred_at);

CREATE TABLE IF NOT EXISTS devices (
  app_id uuid NOT NULL REFERENCES apps (id),
  device_id text NOT NULL,
  first_seen_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  PRIMARY KEY (app_id, device_id)
);

CREATE TABLE IF NOT EXISTS identities (
  app_id uuid NOT NULL REFERENCES apps (id),
  device_id text NOT NULL,
  user_id text NOT NULL,
  first_seen_at timestamptz NOT NULL,
  PRIMARY KEY (app_id, device_id, user_id)
);

-- ES-002: people and sign-in. Below the tables above, so an older database is upgraded in place.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text,
  is_admin boolean NOT NULL DEFAULT false,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- The admin's row. Email and password are filled in from the settings at start.
INSERT INTO users (id, email, is_admin) VALUES ('00000000-0000-0000-0000-000000000001', 'admin', true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

ALTER TABLE apps ADD COLUMN IF NOT EXISTS owner_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001' REFERENCES users (id);
ALTER TABLE apps DROP CONSTRAINT IF EXISTS apps_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS apps_owner_name ON apps (owner_id, name);

-- ES-003: saved funnels. The owner is the app's owner.
CREATE TABLE IF NOT EXISTS funnels (
  id uuid PRIMARY KEY,
  app_id uuid NOT NULL REFERENCES apps (id),
  name text NOT NULL,
  settings jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, name)
);

-- ES-004: a user's devices, for their journey.
CREATE INDEX IF NOT EXISTS identities_app_user ON identities (app_id, user_id);

CREATE OR REPLACE FUNCTION es_flatten(doc json) RETURNS TABLE (key text, value text)
LANGUAGE sql IMMUTABLE AS $$
  WITH RECURSIVE t(k, v) AS (
    SELECT ''::text, doc
    UNION ALL
    SELECT CASE WHEN t.k = '' THEN c.k ELSE t.k || '.' || c.k END, c.v
    FROM t CROSS JOIN LATERAL (
      SELECT o.key AS k, o.value AS v
      FROM json_each(CASE WHEN json_typeof(t.v) = 'object' THEN t.v ELSE '{}'::json END) o
      UNION ALL
      SELECT (a.i - 1)::text, a.v
      FROM json_array_elements(CASE WHEN json_typeof(t.v) = 'array' THEN t.v ELSE '[]'::json END) WITH ORDINALITY a(v, i)
    ) c
  )
  SELECT CASE WHEN k = '' THEN '(value)' ELSE k END,
    (CASE json_typeof(v) WHEN 'string' THEN v #>> '{}' WHEN 'object' THEN '{}' WHEN 'array' THEN '[]' ELSE v::text END)
      COLLATE "und-x-icu"
  FROM t
  WHERE CASE json_typeof(v)
    WHEN 'object' THEN k <> '' AND NOT EXISTS (SELECT 1 FROM json_each(v))
    WHEN 'array' THEN k <> '' AND json_array_length(v) = 0
    ELSE true
  END
$$;

-- JavaScript's Number() for the text a gt/lt filter compares; NULL means "not a number".
CREATE OR REPLACE FUNCTION es_number(t text) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN t ~ '^\s*$' THEN 0
    WHEN t ~ '^\s*[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]{1,3})?\s*$' THEN btrim(t, E' \t\n\r')::numeric
  END
$$;
`;
