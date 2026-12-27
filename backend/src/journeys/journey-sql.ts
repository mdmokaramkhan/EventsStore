export type Kind = 'user' | 'device';

export const SESSIONS_PAGE = 10;
export const ITEMS_PAGE = 100;

/**
 * `ev`: one person's events from the earliest day. `flagged` adds
 *   seen    how many of this device's events up to here carry a userId
 *   is_new  1 where a session starts
 * $1 app, $2 user or device id, $3 earliest instant.
 */
function personCte(kind: Kind) {
  const columns = 'id, seq, name, screen, occurred_at AS at, received_at, user_id, device_id, session_id, platform, app_version';
  const where = 'app_id = $1 AND occurred_at >= $3';
  const events =
    kind === 'device'
      ? `SELECT ${columns} FROM events WHERE ${where} AND device_id = $2 AND user_id IS NULL`
      : // Their own events, plus the anonymous ones of devices only they ever used.
        `SELECT ${columns} FROM events WHERE ${where} AND user_id = $2
        UNION ALL
        SELECT ${columns} FROM events WHERE ${where} AND user_id IS NULL AND device_id = ANY (ARRAY(
          SELECT i.device_id FROM identities i WHERE i.app_id = $1 AND i.user_id = $2 AND NOT EXISTS (
            SELECT 1 FROM identities o WHERE o.app_id = $1 AND o.device_id = i.device_id AND o.user_id <> $2)))`;
  return `WITH ev AS (${events}), flagged AS (
    SELECT *, count(user_id) OVER (PARTITION BY device_id ORDER BY at, received_at, seq) AS seen,
      CASE WHEN at - lag(at) OVER s <= CASE WHEN session_id IS NULL THEN interval '30 minutes' ELSE interval '24 hours' END
        THEN 0 ELSE 1 END AS is_new
    FROM ev
    WINDOW s AS (PARTITION BY device_id, session_id ORDER BY at, received_at, seq)
  )`;
}

/** `flagged` rows with the two login flags. A device person has neither. */
function markedCte(kind: Kind) {
  const flags =
    kind === 'device'
      ? 'false AS before_login, false AS signed_in_here FROM flagged f'
      : `f.user_id IS NULL AND f.seen = 0 AND coalesce(f.at <= i.first_seen_at, false) AS before_login,
        f.user_id IS NOT NULL AND f.seen = 1 AND coalesce(f.at = i.first_seen_at, false) AS signed_in_here
        FROM flagged f LEFT JOIN identities i ON i.app_id = $1 AND i.device_id = f.device_id AND i.user_id = $2`;
  return `${personCte(kind)}, marked AS (SELECT f.*, ${flags})`;
}

export const personSql = (kind: Kind) => `${personCte(kind)}
  SELECT count(*)::int AS events, min(at) AS first, max(at) AS last, coalesce(sum(is_new), 0)::int AS sessions,
    count(DISTINCT device_id)::int AS device_count,
    (SELECT coalesce(json_agg(d), '[]') FROM (
      SELECT device_id AS id,
        (array_agg(platform ORDER BY at DESC, received_at DESC, seq DESC) FILTER (WHERE platform IS NOT NULL))[1] AS platform,
        (array_agg(app_version ORDER BY at DESC, received_at DESC, seq DESC) FILTER (WHERE app_version IS NOT NULL))[1]
          AS "appVersion"
      FROM ev WHERE device_id IS NOT NULL GROUP BY device_id ORDER BY max(at) DESC, device_id LIMIT 20
    ) d) AS devices
  FROM flagged`;

/** A place in time order: occurredAt, createdAt, arrival. */
export interface Position {
  at: string;
  received: string;
  seq: string;
}

const ITEM = 'id, name, screen, at, received_at, seq, user_id, device_id, session_id, before_login, signed_in_here';

/**
 * Items of up to 10 sessions, newest start first, each with its oldest 100 events.
 * One row of an 11th session says there are older ones.
 */
export function sessionsSql(kind: Kind, base: unknown[], before?: Position) {
  const params = [...base];
  const add = (v: unknown) => `$${params.push(v)}`;
  const older = before
    ? `AND (at, received_at, seq) < (${add(before.at)}::timestamptz, ${add(before.received)}::timestamptz, ${add(before.seq)}::bigint)`
    : '';
  return {
    params,
    sql: `${markedCte(kind)}, numbered AS (
      SELECT *, sum(is_new) OVER (PARTITION BY device_id, session_id ORDER BY at, received_at, seq) AS part FROM marked
    ), placed AS (
      SELECT *, first_value(seq) OVER s AS start_seq, row_number() OVER s AS n
      FROM numbered
      WINDOW s AS (PARTITION BY device_id, session_id, part ORDER BY at, received_at, seq)
    ), chosen AS (
      SELECT seq AS start_seq, row_number() OVER (ORDER BY at DESC, received_at DESC, seq DESC) AS pos
      FROM placed WHERE n = 1 ${older}
      ORDER BY pos LIMIT ${SESSIONS_PAGE + 1}
    ), totals AS (
      SELECT start_seq, count(*)::int AS events, max(at) AS ended_at,
        (array_agg(platform ORDER BY n DESC) FILTER (WHERE platform IS NOT NULL))[1] AS latest_platform,
        (array_agg(app_version ORDER BY n DESC) FILTER (WHERE app_version IS NOT NULL))[1] AS latest_version
      FROM placed JOIN chosen USING (start_seq) GROUP BY start_seq
    )
    SELECT pos::int, start_seq, n::int, events, ended_at, latest_platform, latest_version, ${ITEM}
    FROM chosen JOIN totals USING (start_seq) JOIN placed USING (start_seq)
    WHERE n <= CASE WHEN pos <= ${SESSIONS_PAGE} THEN ${ITEMS_PAGE} ELSE 1 END
    ORDER BY pos, n`,
  };
}

export interface ItemsCursor {
  device: string | null;
  session: string | null;
  start: Position;
  last: Position;
}

/** The next events of one session, after `last`. One extra row says there are more. */
export function sessionEventsSql(kind: Kind, base: unknown[], { device, session, start, last }: ItemsCursor) {
  const params = [...base];
  const add = (v: unknown) => `$${params.push(v)}`;
  const tuple = (p: Position) => `(${add(p.at)}::timestamptz, ${add(p.received)}::timestamptz, ${add(p.seq)}::bigint)`;
  return {
    params,
    sql: `${markedCte(kind)}, rest AS (
      SELECT *, sum(is_new) OVER (ORDER BY at, received_at, seq) - is_new AS breaks_before, is_new AS starts
      FROM marked
      WHERE device_id IS NOT DISTINCT FROM ${add(device)} AND session_id IS NOT DISTINCT FROM ${add(session)}
        AND (at, received_at, seq) >= ${tuple(start)}
    ), numbered AS (
      -- The first row is the session's start; a later break ends it.
      SELECT *, sum(starts) OVER (ORDER BY at, received_at, seq) - first_value(starts) OVER (ORDER BY at, received_at, seq) AS part
      FROM rest
    )
    SELECT ${ITEM} FROM numbered WHERE part = 0 AND (at, received_at, seq) > ${tuple(last)}
    ORDER BY at, received_at, seq LIMIT ${ITEMS_PAGE + 1}`,
  };
}

/**
 * What people did after their first `name` event in [start, end): the rest of that
 * session, at most 24 hours on. Within 24 hours only a session without a sessionId
 * can break (30 quiet minutes).
 */
export function pathsSql(appId: string, name: string, start: string, end: string, depth: number) {
  return {
    params: [appId, start, end, name, depth + 1],
    sql: `WITH linked AS (
      SELECT device_id, min(user_id) AS user_id FROM identities WHERE app_id = $1 GROUP BY device_id HAVING count(*) = 1
    ), ev AS (
      SELECT CASE WHEN coalesce(e.user_id, l.user_id) IS NULL THEN 'device' ELSE 'user' END COLLATE "C" AS kind,
        coalesce(e.user_id, l.user_id, e.device_id) COLLATE "C" AS pid,
        e.device_id, e.session_id, e.name COLLATE "C" AS name, e.occurred_at AS at, e.received_at, e.seq
      FROM events e LEFT JOIN linked l ON e.user_id IS NULL AND l.device_id = e.device_id
      WHERE e.app_id = $1 AND e.occurred_at >= $2::timestamptz AND e.occurred_at < $3::timestamptz + interval '24 hours'
    ), starts AS (
      SELECT DISTINCT ON (kind, pid) * FROM ev
      WHERE pid IS NOT NULL AND name = $4 AND at < $3::timestamptz
      ORDER BY kind, pid, at, received_at, seq
    ), after AS (
      SELECT e.kind, e.pid, e.name, e.at, e.received_at, e.seq,
        CASE WHEN e.session_id IS NULL AND e.at - lag(e.at) OVER w > interval '30 minutes' THEN 1 ELSE 0 END AS break
      FROM starts s JOIN ev e ON e.kind = s.kind AND e.pid = s.pid
        AND e.device_id IS NOT DISTINCT FROM s.device_id AND e.session_id IS NOT DISTINCT FROM s.session_id
        AND (e.at, e.received_at, e.seq) >= (s.at, s.received_at, s.seq) AND e.at <= s.at + interval '24 hours'
      WINDOW w AS (PARTITION BY e.kind, e.pid ORDER BY e.at, e.received_at, e.seq)
    ), session AS (
      SELECT *, sum(break) OVER w AS breaks, lag(name) OVER w AS previous
      FROM after
      WINDOW w AS (PARTITION BY kind, pid ORDER BY at, received_at, seq)
    ), person AS (
      -- The same name in a row is one step.
      SELECT (array_agg(name ORDER BY at, received_at, seq))[1:$5::int] AS events,
        count(*) AS steps,
        (array_agg(name ORDER BY at DESC, received_at DESC, seq DESC))[1] AS last
      FROM session WHERE breaks = 0 AND name IS DISTINCT FROM previous
      GROUP BY kind, pid
    )
    SELECT (SELECT count(*)::int FROM person) AS started,
      (SELECT count(*)::int FROM person WHERE steps = 1) AS stopped_at_once,
      (SELECT row_to_json(x) FROM (
        SELECT last AS name, count(*)::int AS people FROM person GROUP BY last ORDER BY count(*) DESC, last LIMIT 1
      ) x) AS last_event,
      (SELECT coalesce(json_agg(x), '[]') FROM (
        SELECT events, steps <= $5 AS stopped, count(*)::int AS people FROM person
        GROUP BY 1, 2 ORDER BY count(*) DESC, events, 2 DESC LIMIT 10
      ) x) AS paths`,
  };
}
