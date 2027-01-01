import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { createCostHistory, rangeOf } from '../../app/backend/cost-history.js';

const quiet = { info() {}, warn() {}, error() {} };
const STATS = ['sensor.import_cost', 'sensor.gas_total'];

function world({ at = Date.UTC(2027, 0, 15, 12), ids = () => STATS } = {}) {
  const w = { at, asked: [], broken: false };
  w.ha = {
    command: async (type, p) => {
      w.asked.push({ type, ...p });
      if (w.broken) throw new Error('not connected');
      return { 'sensor.import_cost': [{ start: 1_000, end: 2_000, change: 1.5 }, { start: 2_000, end: 3_000, change: null }], 'sensor.other': [{ start: 1_000, change: 9 }] };
    },
  };
  w.history = createCostHistory({ ha: w.ha, ids, now: () => w.at });
  return w;
}

test('the last month by day; this year and last by month, with the same days a year ago', async () => {
  const w = world();
  assert.deepEqual(await w.history.read('day'), { days: { 'sensor.import_cost': { 1000: 1.5 } } }, 'only what was asked for, and only numbers');
  assert.deepEqual(w.asked, [{ type: 'recorder/statistics_during_period', start_time: '2026-12-14T12:00:00.000Z', statistic_ids: STATS, period: 'day', types: ['change'], units: { energy: 'kWh', volume: 'm³' } }]);
  assert.deepEqual(Object.keys(await w.history.read('month')), ['months', 'past']);
  assert.deepEqual(w.asked.slice(1).map((p) => [p.period, p.start_time, p.end_time]), [['month', '2026-01-02T00:00:00.000Z', undefined], ['day', '2026-01-02T00:00:00.000Z', '2026-01-16T02:00:00.000Z']]);
  await w.history.read('year');
  assert.equal(w.asked.length, 3, 'the year shows the same parts');
  for (const span of ['week', '__proto__', undefined]) assert.equal(await w.history.read(span), null);
});

test('around New Year the question covers the year of every time zone', () => {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const first = Date.UTC(2027, 0, 1, 1); // 1 January in Europe, still 31 December in America
  assert.equal(day(rangeOf('months', first).start), '2025-01-02');
  assert.deepEqual([day(rangeOf('past', first).start), day(rangeOf('past', first).end)], ['2025-12-02', '2026-01-01']);
  const leap = Date.UTC(2028, 1, 29, 20);
  assert.deepEqual([day(rangeOf('past', leap).start), day(rangeOf('past', leap).end)], ['2027-02-02', '2027-03-02']);
});

test('an answer is kept for a while, a failure only shortly, and other statistics are asked at once', async () => {
  let ids = STATS;
  const w = world({ ids: () => ids });
  await Promise.all([w.history.read('day'), w.history.read('day')]);
  w.at += 9 * 60_000;
  await w.history.read('day');
  assert.equal(w.asked.length, 1);
  w.at += 2 * 60_000;
  w.broken = true;
  assert.equal(await w.history.read('day'), null);
  w.at += 20_000;
  assert.equal(await w.history.read('day'), null);
  assert.equal(w.asked.length, 2);
  w.at += 11_000;
  w.broken = false;
  assert.ok(await w.history.read('day'));
  ids = ['sensor.import_cost'];
  await w.history.read('day');
  assert.deepEqual(w.asked.at(-1).statistic_ids, ids);
  ids = [];
  assert.deepEqual(await w.history.read('month'), { months: {}, past: {} });
  ids = null;
  assert.equal(await w.history.read('day'), null, 'the Energy settings are not known yet');
  assert.equal(w.asked.length, 4);
});

test('/api/ha/costs knows three spans, and takes nothing else from a request', async () => {
  const w = world();
  const dir = mkdtempSync(join(tmpdir(), 'hhd-'));
  const server = createServer(createHandler({ mode: 'live', root: dir, ha: w.ha, energy: { snapshot: () => null }, costHistory: w.history, log: quiet }));
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const get = async (query) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/ha/costs${query}`);
    return [res.status, await res.json()];
  };
  try {
    assert.deepEqual(await get('?span=day&id=sensor.secret'), [200, { span: 'day', days: { 'sensor.import_cost': { 1000: 1.5 } } }]);
    assert.deepEqual(w.asked[0].statistic_ids, STATS);
    for (const query of ['', '?span=', '?span=week']) assert.deepEqual(await get(query), [400, { error: 'span' }], query);
    w.broken = true;
    assert.deepEqual(await get('?span=month'), [503, { error: 'not loaded' }]);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
