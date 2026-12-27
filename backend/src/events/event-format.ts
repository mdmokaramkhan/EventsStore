import { BadRequestException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';

/** An event as read from a request, before it is stored. */
export interface NewEvent {
  eventId: string;
  name: string;
  occurredAt: string;
  deviceId: string | null;
  userId: string | null;
  sessionId: string | null;
  platform: string | null;
  appVersion: string | null;
  screen: string | null;
  properties: Record<string, unknown>;
  body: unknown;
}

export interface EventError {
  index: number;
  field: string;
  message: string;
}

const MAX_TEXT = 200;
const MAX_STRICT_EVENTS = 500;
const CLOCK_SKEW_MS = 5 * 60_000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)$/;

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'object' && Object.keys(v).length === 0);

/** An ISO 8601 time with a zone, or null. */
export function parseTime(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const m = ISO.exec(v);
  if (!m) return null;
  // Date.parse rolls 30 February over to March.
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  const time = new Date(v);
  // Year 0 is not a date in PostgreSQL.
  return time.getTime() >= Date.parse('0001-01-01T00:00:00Z') ? time : null;
}

const hasNul = (v: unknown): boolean =>
  typeof v === 'string'
    ? v.includes('\0')
    : typeof v === 'object' && v !== null && Object.entries(v).some(([k, x]) => k.includes('\0') || hasNul(x));

/** Removes what PostgreSQL can't store: NUL characters and half of a surrogate pair. */
function clean(v: unknown): unknown {
  if (typeof v === 'string') return Buffer.from(v.replaceAll('\0', '')).toString();
  if (Array.isArray(v)) return v.map(clean);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), clean(x)]));
  return v;
}

const clampTime = (time: Date | null, createdAt: Date) =>
  (time && time.getTime() <= createdAt.getTime() + CLOCK_SKEW_MS ? time : createdAt).toISOString();

const normalise = (key: string) => key.toLowerCase().replace(/[-_\s]/g, '');

const looseText = (v: unknown) => {
  const text = typeof v === 'number' || typeof v === 'boolean' ? String(v) : v;
  return typeof text === 'string' && text.length > 0 && text.length <= MAX_TEXT ? text : null;
};

/** Without a key: take whatever is there, under any spelling. Never rejects. */
function lenient(item: unknown, createdAt: Date): NewEvent {
  const body = clean(item);
  const entries = isObject(body) ? Object.entries(body) : [];
  const used = new Set<string>();
  const take = <T>(names: string[], read: (v: unknown) => T | null): T | null => {
    for (const name of names) {
      for (const [key, value] of entries) {
        const result = normalise(key) === name ? read(value) : null;
        if (result !== null) {
          used.add(key);
          return result;
        }
      }
    }
    return null;
  };
  const nestedUserId = () => {
    const user = entries.find(([k, v]) => normalise(k) === 'user' && isObject(v))?.[1];
    return looseText(Object.entries(user ?? {}).find(([k]) => normalise(k) === 'id')?.[1]);
  };

  const fields = {
    eventId: take(['eventid'], looseText) ?? randomUUID(),
    name: take(['name', 'type', 'event'], looseText) ?? 'unknown',
    occurredAt: clampTime(take(['occurredat'], parseTime), createdAt),
    deviceId: take(['deviceid'], looseText),
    userId: take(['userid'], looseText) ?? nestedUserId(),
    sessionId: take(['sessionid', 'session'], looseText),
    platform: take(['platform'], looseText),
    appVersion: take(['appversion'], looseText),
    screen: take(['screen'], looseText),
  };
  const given = take(['properties'], (v) => (isObject(v) ? v : null));
  const properties = isObject(body)
    ? { ...Object.fromEntries(entries.filter(([k]) => !used.has(k))), ...given }
    : { value: body };
  return { ...fields, properties, body };
}

/** With a key: the documented fields, or an error for each thing wrong. */
function strict(item: unknown, index: number, createdAt: Date, errors: EventError[]): NewEvent | null {
  const before = errors.length;
  const fail = (field: string, message: string) => void errors.push({ index, field, message });
  if (!isObject(item) || isEmpty(item)) {
    fail('', 'event must be a non-empty JSON object');
    return null;
  }
  for (const [key, value] of Object.entries(item)) {
    if (key.includes('\0') || hasNul(value)) fail(key.replaceAll('\0', ''), 'text must not contain the NUL character');
  }
  const text = (field: string, required: boolean) => {
    const value = item[field];
    if (value === undefined || value === null) {
      if (required) fail(field, `${field} is required`);
      return null;
    }
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TEXT) {
      fail(field, `${field} must be text of 1-${MAX_TEXT} characters`);
      return null;
    }
    return value;
  };

  const eventId = text('eventId', true);
  const name = text('name', true);
  const time = parseTime(item.occurredAt);
  if (item.occurredAt === undefined || item.occurredAt === null) fail('occurredAt', 'occurredAt is required');
  else if (!time) fail('occurredAt', 'occurredAt must be ISO 8601 with a time zone');
  const deviceId = text('deviceId', false);
  const userId = text('userId', false);
  if (item.deviceId == null && item.userId == null) fail('deviceId', 'deviceId or userId is required');
  const sessionId = text('sessionId', false);
  const platform = text('platform', false);
  const appVersion = text('appVersion', false);
  const screen = text('screen', false);
  const properties = item.properties ?? {};
  if (!isObject(properties)) fail('properties', 'properties must be an object');
  if (errors.length > before) return null;

  return clean({
    eventId,
    name,
    occurredAt: clampTime(time, createdAt),
    deviceId,
    userId,
    sessionId,
    platform,
    appVersion,
    screen,
    properties,
    body: item,
  }) as NewEvent;
}

/**
 * Splits a request into events:
 *  - a JSON array: every element is an event
 *  - { ...batchFields, events: [...] }: every item in `events` is an event, with the
 *    other top-level fields (e.g. batch_id, sent_at) copied into each one
 *  - anything else: one event
 * One bad event rejects the whole request.
 */
export function parseRequest(body: unknown, keyed: boolean, createdAt: Date): { single: boolean; events: NewEvent[] } {
  const wrapped = isObject(body) && Array.isArray(body.events);
  const single = !wrapped && !Array.isArray(body);
  let items: unknown[] = Array.isArray(body) ? body : [body];
  if (wrapped) {
    const { events, ...rest } = body as { events: unknown[] };
    // A copied event id would make every item in the batch a duplicate of the first.
    const batchFields = Object.fromEntries(Object.entries(rest).filter(([k]) => normalise(k) !== 'eventid'));
    items = events.map((e) => (isObject(e) && !isEmpty(e) ? { ...batchFields, ...e } : e));
  }

  if (single && isEmpty(body)) throw new BadRequestException('Request body must be non-empty JSON');
  if (items.length === 0) throw new BadRequestException('Batch must contain at least one event');
  if (keyed && items.length > MAX_STRICT_EVENTS) {
    throw new BadRequestException(`At most ${MAX_STRICT_EVENTS} events per request`);
  }

  const errors: EventError[] = [];
  const events: NewEvent[] = [];
  let invalid = 0;
  items.forEach((item, index) => {
    let event: NewEvent | null = null;
    if (isEmpty(item) || (wrapped && !isObject(item))) {
      errors.push({ index, field: '', message: 'event must be a non-empty JSON object' });
    } else {
      event = keyed ? strict(item, index, createdAt, errors) : lenient(item, createdAt);
    }
    if (event) events.push(event);
    else invalid++;
  });

  if (invalid) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: `${invalid} invalid event${invalid === 1 ? '' : 's'}`,
      errors: errors.slice(0, 50),
    });
  }
  return { single, events };
}
