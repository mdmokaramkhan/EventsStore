import { readDays, readSettings } from './funnel-settings.js';

const good = { steps: ['a', 'b'], range: { preset: 'last7' }, window: { value: 1, unit: 'days' }, split: null };

it('accepts the documented settings and nothing else', () => {
  expect(readSettings(good)).toEqual(good);
  for (const change of [
    { steps: ['a'] },
    { steps: Array(9).fill('a') },
    { steps: ['a', ''] },
    { range: { preset: 'last7', from: '2026-01-01' } },
    { range: { preset: 'custom', from: '2026-02-30', to: '2026-03-01' } },
    { range: { preset: 'custom', from: '2026-03-02', to: '2026-03-01' } },
    { window: { value: 91, unit: 'days' } },
    { window: { value: 0.5, unit: 'hours' } },
    { window: { value: 1, unit: 'toString' } },
    { split: { by: 'screen' } },
    { split: { by: 'property' } },
    { split: undefined },
  ]) {
    expect(() => readSettings({ ...good, ...change }), JSON.stringify(change)).toThrow();
  }
});

it('counts days in India time and stops at the earliest day', () => {
  // 20:00 UTC on 26 December is already 27 December in India.
  const now = Date.parse('2026-12-26T20:00:00Z');
  expect(readDays({ preset: 'last30' }, now)).toEqual({
    from: '2026-11-28',
    to: '2026-12-27',
    clamped: false,
    start: '2026-11-27T18:30:00.000Z',
    end: '2026-12-27T18:30:00.000Z',
  });
  expect(readDays({ preset: 'custom', from: '2026-01-01', to: '2026-12-01' }, now)).toMatchObject({
    from: '2026-09-28',
    clamped: true,
  });
});
