import { windowSeconds, type FunnelSettings } from './funnel-settings.js';

/**
 * `people`: one row for everyone who reached step 1, at the furthest step of any attempt.
 *   reached  how many steps
 *   at, seq  the event that got them there first
 *   start_rn their first-step event in that attempt, as a position in `base`
 *
 * One window pass per step: each row carries the latest start of an attempt that had
 * reached the step before on an earlier row. `rn` is a person's events in the order
 * occurredAt, createdAt, arrival, so max(at) and max(rn) belong to the same start.
 */
export function peopleSql(appId: string, settings: FunnelSettings, start: string, end: string) {
  const params: unknown[] = [appId, settings.steps, start, end, windowSeconds(settings.window)];
  const step = settings.steps.map((name) => `$${params.push(name)}`);
  const count = step.length;

  const passes = step.slice(1).map((name, i) => {
    const k = i + 2;
    const matches = `name = ${name} AND at <= max(at${k - 1}) OVER w + make_interval(secs => $5)`;
    return `p${k} AS (
      SELECT *, CASE WHEN ${matches} THEN max(at${k - 1}) OVER w END AS at${k},
        CASE WHEN ${matches} THEN max(rn${k - 1}) OVER w END AS rn${k}
      FROM p${k - 1}
      WINDOW w AS (PARTITION BY kind, pid ORDER BY rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    )`;
  });

  const furthest = (value: (k: number) => string) =>
    `CASE ${Array.from({ length: count }, (_, i) => count - i)
      .map((k) => `WHEN rn${k} IS NOT NULL THEN ${value(k)}`)
      .join(' ')} END`;

  const sql = `WITH linked AS (
      -- A device is a user only when exactly one user was ever seen on it.
      SELECT device_id, min(user_id) AS user_id FROM identities WHERE app_id = $1 GROUP BY device_id HAVING count(*) = 1
    ), found AS (
      SELECT CASE WHEN coalesce(e.user_id, l.user_id) IS NULL THEN 'device' ELSE 'user' END COLLATE "C" AS kind,
        coalesce(e.user_id, l.user_id, e.device_id) COLLATE "C" AS pid,
        e.name, e.occurred_at AS at, e.received_at, e.seq
      FROM events e LEFT JOIN linked l ON e.user_id IS NULL AND l.device_id = e.device_id
      WHERE e.app_id = $1 AND e.name = ANY($2::text[]) AND e.occurred_at >= $3::timestamptz
        AND e.occurred_at < $4::timestamptz + make_interval(secs => $5)
    ), base AS (
      SELECT kind, pid, name, at, seq, row_number() OVER (PARTITION BY kind, pid ORDER BY at, received_at, seq) AS rn
      FROM found WHERE pid IS NOT NULL
    ), p1 AS (
      SELECT *, CASE WHEN name = ${step[0]} AND at < $4::timestamptz THEN at END AS at1,
        CASE WHEN name = ${step[0]} AND at < $4::timestamptz THEN rn END AS rn1
      FROM base
    ), ${passes.join(', ')}, people AS (
      SELECT DISTINCT ON (kind, pid) kind, pid, reached, at, seq, start_rn
      FROM (
        SELECT kind, pid, at, seq, rn, ${furthest(String)} AS reached, ${furthest((k) => `rn${k}`)} AS start_rn
        FROM p${count}
      ) best
      WHERE reached IS NOT NULL
      ORDER BY kind, pid, reached DESC, rn
    )`;
  return { sql, params };
}

/** How many people stopped at each step, per split value: top 5 values, the rest, and not set. */
export function runSql(appId: string, settings: FunnelSettings, start: string, end: string) {
  const { sql, params } = peopleSql(appId, settings, start, end);
  const { split } = settings;
  let value = 'NULL::text';
  let join = '';
  if (split) {
    if (split.by === 'platform') value = 'e.platform';
    else if (split.by === 'appVersion') value = 'e.app_version';
    else {
      const key = `$${params.push(split.key)}::text`;
      value = `CASE WHEN jsonb_typeof(e.properties -> ${key}) IN ('string', 'number', 'boolean')
        THEN nullif(e.properties ->> ${key}, '') END`;
    }
    join = `JOIN base b ON b.kind = people.kind AND b.pid = people.pid AND b.rn = people.start_rn
      JOIN events e ON e.seq = b.seq`;
  }
  return {
    params,
    sql: `${sql}, per AS (
        SELECT ${value} AS value, reached, count(*) AS n FROM people ${join} GROUP BY 1, 2
      ), ranked AS (
        SELECT value, row_number() OVER (ORDER BY sum(n) DESC, value COLLATE "C") AS pos
        FROM per WHERE value IS NOT NULL GROUP BY value
      )
      -- place: the five values in order, then other (6), then not set (7)
      SELECT kind, value, reached, sum(n)::int AS n
      FROM (
        SELECT CASE WHEN per.value IS NULL THEN 'notSet' WHEN pos <= 5 THEN 'value' ELSE 'other' END AS kind,
          CASE WHEN pos <= 5 THEN per.value END AS value,
          CASE WHEN per.value IS NULL THEN 7 WHEN pos <= 5 THEN pos ELSE 6 END AS place, reached, n
        FROM per LEFT JOIN ranked ON ranked.value = per.value
      ) placed
      GROUP BY place, kind, value, reached
      ORDER BY place`,
  };
}

export interface Cursor {
  at: string;
  kind: string;
  id: string;
}

export const DROPPED_PAGE = 100;

/** People who stopped one step short of `step`: the total, and one page plus one row. */
export function droppedSql(appId: string, settings: FunnelSettings, start: string, end: string, step: number, cursor?: Cursor) {
  const { sql, params } = peopleSql(appId, settings, start, end);
  const add = (v: unknown) => `$${params.push(v)}`;
  const stopped = add(step - 1);
  let after = '';
  if (cursor) {
    const at = `${add(cursor.at)}::timestamptz`;
    after = `WHERE at < ${at} OR (at = ${at} AND (kind, pid) > (${add(cursor.kind)}, ${add(cursor.id)}))`;
  }
  return {
    params,
    sql: `${sql}, gone AS (
        SELECT kind, pid, at, seq FROM people WHERE reached = ${stopped}
      ), page AS (
        SELECT * FROM gone ${after} ORDER BY at DESC, kind, pid LIMIT ${DROPPED_PAGE + 1}
      )
      SELECT (SELECT count(*)::int FROM gone) AS total, p.kind, p.pid, p.at, e.platform
      FROM (SELECT 1) one
      LEFT JOIN (page p JOIN events e ON e.seq = p.seq) ON true
      ORDER BY p.at DESC, p.kind, p.pid`,
  };
}
