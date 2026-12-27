import { parseRequest } from './event-format.js';
import { parseSearch } from './search-query.js';

const now = new Date('2026-01-05T06:00:02.120Z');
const errorsOf = (run: () => unknown) => {
  try {
    run();
  } catch (e: any) {
    return e.getResponse();
  }
  throw new Error('expected a rejection');
};

it('reads an old keyless event', () => {
  const body = { type: 'app_open', session: 's1', 'device-id': 'd1', priority: 'p1', user: { id: 42 } };
  const { single, events } = parseRequest(body, false, now);
  expect(single).toBe(true);
  expect(events[0]).toMatchObject({ name: 'app_open', sessionId: 's1', deviceId: 'd1', userId: '42', body });
  expect(events[0].properties).toEqual({ priority: 'p1', user: { id: 42 } });
  expect(events[0].occurredAt).toBe(now.toISOString());
});

it('copies batch fields into items, but never the event id', () => {
  const { events } = parseRequest({ eventId: 'x', batch_id: 'b', events: [{ a: 1 }, { a: 2 }] }, false, now);
  expect(events[0].eventId).not.toBe(events[1].eventId);
  expect(events[1].body).toEqual({ batch_id: 'b', a: 2 });
});

it('keeps non-object array items and removes NUL', () => {
  const { events } = parseRequest(['a\u0000b'], false, now);
  expect(events[0].properties).toEqual({ value: 'ab' });
});

it('accepts a keyed event and clamps a fast clock', () => {
  const event = { eventId: 'e1', name: 'n', occurredAt: '2026-01-05T11:30:00+05:30', deviceId: 'd' };
  expect(parseRequest(event, true, now).events[0].occurredAt).toBe('2026-01-05T06:00:00.000Z');
  const fast = { ...event, occurredAt: '2027-01-01T00:00:00Z' };
  expect(parseRequest(fast, true, now).events[0].occurredAt).toBe(now.toISOString());
});

it('lists every bad keyed event', () => {
  const good = { eventId: 'e1', name: 'n', occurredAt: '2026-01-05T06:00:00Z', userId: 'u' };
  const response = errorsOf(() => parseRequest([good, { ...good, name: '' }, { ...good, occurredAt: '2026-02-30T00:00:00Z' }], true, now));
  expect(response.message).toBe('2 invalid events');
  expect(response.errors.map((e: any) => [e.index, e.field])).toEqual([
    [1, 'name'],
    [2, 'occurredAt'],
  ]);
});

it('rejects empty and oversized requests', () => {
  for (const body of [{}, [], { events: [] }]) expect(() => parseRequest(body, false, now)).toThrow();
  expect(() => parseRequest(Array(501).fill({ a: 1 }), true, now)).toThrow('At most 500');
  expect(parseRequest(Array(501).fill({ a: 1 }), false, now).events).toHaveLength(501);
});

it('checks search parameters', () => {
  expect(parseSearch({})).toMatchObject({ page: 1, pageSize: 25, sort: 'createdAt', order: 'desc', filters: [] });
  for (const query of [{ pageSize: '101' }, { page: '0' }, { nope: '1' }, { appId: 'x' }, { filters: '{' }]) {
    expect(() => parseSearch(query)).toThrow();
  }
});
