import { BadRequestException } from '@nestjs/common';
import { parseTime } from './event-format.js';

const OPERATORS = ['contains', 'equals', 'not_equals', 'gt', 'lt', 'exists'] as const;
const PARAMS = ['appId', 'page', 'pageSize', 'sort', 'order', 'from', 'to', 'search', 'filters'];

export interface Filter {
  key: string;
  op: (typeof OPERATORS)[number];
  value: string;
}

export interface SearchQuery {
  appId?: string;
  page: number;
  pageSize: number;
  sort: 'createdAt' | 'occurredAt';
  order: 'asc' | 'desc';
  from?: Date;
  to?: Date;
  search: string;
  filters: Filter[];
}

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);

const bad = (message: string) => new BadRequestException(message);

/** Rejects parameters the route doesn't know, and ones given twice. */
export function readParams(query: Record<string, unknown>, known: string[]): Record<string, string | undefined> {
  for (const [name, value] of Object.entries(query)) {
    if (!known.includes(name)) throw bad(`Unknown parameter: ${name}`);
    if (typeof value !== 'string') throw bad(`${name} must be given once`);
  }
  return query as Record<string, string>;
}

export function readAppId(value: string | undefined) {
  if (value !== undefined && !isUuid(value)) throw bad('appId must be a UUID');
  return value;
}

export function parseSearch(query: Record<string, unknown>): SearchQuery {
  const q = readParams(query, PARAMS);
  const number = (name: 'page' | 'pageSize', fallback: number, max: number) => {
    const value = q[name];
    if (value === undefined) return fallback;
    const n = /^\d+$/.test(value) ? Number(value) : 0;
    if (n < 1 || n > max) throw bad(`${name} must be a number from 1 to ${max}`);
    return n;
  };
  const choice = <T extends string>(name: 'sort' | 'order', allowed: T[], fallback: T): T => {
    const value = (q[name] ?? fallback) as T;
    if (!allowed.includes(value)) throw bad(`${name} must be ${allowed.join(' or ')}`);
    return value;
  };
  const time = (name: 'from' | 'to') => {
    if (q[name] === undefined) return undefined;
    const value = parseTime(q[name]);
    if (!value) throw bad(`${name} must be ISO 8601 with a time zone`);
    return value;
  };

  const search = (q.search ?? '').trim();
  if (search.length > 200 || search.includes('\0')) throw bad('search must be text of up to 200 characters');

  return {
    appId: readAppId(q.appId),
    page: number('page', 1, 1_000_000_000),
    pageSize: number('pageSize', 25, 100),
    sort: choice('sort', ['createdAt', 'occurredAt'], 'createdAt'),
    order: choice('order', ['asc', 'desc'], 'desc'),
    from: time('from'),
    to: time('to'),
    search,
    filters: parseFilters(q.filters),
  };
}

function parseFilters(raw: string | undefined): Filter[] {
  if (raw === undefined) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    throw bad('filters must be JSON');
  }
  if (!Array.isArray(list) || list.length > 20) throw bad('filters must be a list of up to 20 filters');
  const filters = list.map((f: any): Filter => {
    const value = f?.op === 'exists' ? '' : f?.value;
    const valid =
      typeof f?.key === 'string' && OPERATORS.includes(f.op) && typeof value === 'string' && !`${f.key}${value}`.includes('\0');
    if (!valid) throw bad('each filter needs a text key, a known op and a text value');
    return { key: f.key, op: f.op, value };
  });
  return filters.filter((f) => f.key !== '');
}
