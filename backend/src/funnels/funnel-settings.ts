import { BadRequestException } from '@nestjs/common';

export interface FunnelSettings {
  steps: string[];
  range: { preset: 'last7' | 'last30' | 'last90' } | { preset: 'custom'; from: string; to: string };
  window: { value: number; unit: 'minutes' | 'hours' | 'days' };
  split: null | { by: 'platform' } | { by: 'appVersion' } | { by: 'property'; key: string };
}

export const SETTING_FIELDS = ['steps', 'range', 'window', 'split'];

const UNIT_SECONDS = { minutes: 60, hours: 3600, days: 86_400 };
const DAY_MS = 86_400_000;
const INDIA_MS = 5.5 * 3_600_000; // Asia/Kolkata has no daylight saving.
const RETENTION_DAYS = 90;

const bad = (message: string) => new BadRequestException(message);

/** A JSON object with no fields outside `fields`. */
export function readObject(v: unknown, fields: string[], what: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad(`${what} must be an object`);
  const unknown = Object.keys(v).find((k) => !fields.includes(k));
  if (unknown !== undefined) throw bad(`Unknown field: ${unknown.slice(0, 50)}`);
  return v as Record<string, unknown>;
}

/** Text of 1-200 characters that PostgreSQL can store. */
export function readText(v: unknown, what: string): string {
  if (typeof v !== 'string' || v.length < 1 || v.length > 200 || v.includes('\0')) {
    throw bad(`${what} must be text of 1-200 characters`);
  }
  return Buffer.from(v).toString();
}

const isDate = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  v >= '0001' &&
  // 30 February would roll over to March.
  new Date(`${v}T00:00:00Z`).toJSON()?.startsWith(v) === true;

export function readRange(v: unknown): FunnelSettings['range'] {
  const preset = (v as any)?.preset;
  if (preset === 'last7' || preset === 'last30' || preset === 'last90') {
    readObject(v, ['preset'], 'range');
    return { preset };
  }
  const { from, to } = readObject(v, ['preset', 'from', 'to'], 'range');
  if (preset !== 'custom' || !isDate(from) || !isDate(to) || from > to) {
    throw bad('range needs a preset, or custom dates (YYYY-MM-DD) with from before to');
  }
  return { preset, from, to };
}

function readWindow(v: unknown): FunnelSettings['window'] {
  const { value, unit } = readObject(v, ['value', 'unit'], 'window');
  const seconds = Object.hasOwn(UNIT_SECONDS, String(unit)) ? UNIT_SECONDS[unit as keyof typeof UNIT_SECONDS] : 0;
  if (!Number.isInteger(value) || (value as number) < 1 || !seconds || (value as number) * seconds > RETENTION_DAYS * 86_400) {
    throw bad('Use 1 minute to 90 days.');
  }
  return { value, unit } as FunnelSettings['window'];
}

function readSplit(v: unknown): FunnelSettings['split'] {
  if (v === null) return null;
  const by = (v as any)?.by;
  if (by === 'property') return { by, key: readText(readObject(v, ['by', 'key'], 'split').key, 'split key') };
  readObject(v, ['by'], 'split');
  if (by !== 'platform' && by !== 'appVersion') throw bad('split must be platform, appVersion, property or null');
  return { by };
}

export function readSettings(body: Record<string, unknown>): FunnelSettings {
  const { steps } = body;
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 8) throw bad('A funnel needs 2 to 8 steps');
  return {
    steps: steps.map((s) => readText(s, 'each step')),
    range: readRange(body.range),
    window: readWindow(body.window),
    split: readSplit(body.split),
  };
}

export const windowSeconds = ({ value, unit }: FunnelSettings['window']) => value * UNIT_SECONDS[unit];

/** The start of the earliest day any report reads: today - 90, India time. */
export const earliestStart = (now = Date.now()) =>
  readDays({ preset: 'custom', from: '0001-01-01', to: '9000-01-01' }, now).start;

/** The India-time days a range covers, and the instants they start and end. */
export function readDays(range: FunnelSettings['range'], now = Date.now()) {
  const day = (daysAgo: number) => new Date(now + INDIA_MS - daysAgo * DAY_MS).toISOString().slice(0, 10);
  const startOf = (date: string) => Date.parse(`${date}T00:00:00Z`) - INDIA_MS;
  const earliest = day(RETENTION_DAYS);
  const asked =
    range.preset === 'custom' ? range : { from: day(Number(range.preset.slice(4)) - 1), to: day(0) };
  const clamped = asked.from < earliest;
  const from = clamped ? earliest : asked.from;
  return {
    from,
    to: asked.to,
    clamped,
    start: new Date(startOf(from)).toISOString(),
    end: new Date(startOf(asked.to) + DAY_MS).toISOString(), // exclusive
  };
}
