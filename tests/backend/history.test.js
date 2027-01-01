import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, HISTORY_IDS, quarters, SPAN_MS, STEP_MS } from '../../app/backend/history.js';

const NOW = Date.parse('2027-01-01T12:07:00Z');
const states = {
  'sensor.t': { s: '20', a: { device_class: 'temperature' } }, 'sensor.h': { s: '50', a: { device_class: 'humidity' } },
  'sensor.c': { s: '700', a: { device_class: 'carbon_dioxide' } }, 'sensor.power': { s: '9', a: { device_class: 'power' } }, 'sensor.bare': { s: '1' },
};

/** A Home Assistant with one row of 5 minutes for each sensor, that counts what it is asked. */
function house({ fails = false } = {}) {
  const asked = [];
  return {
    asked,
    command: async (type, params) => {
      asked.push({ type, ...params });
      if (fails) throw new Error('no');
      return Object.fromEntries(params.statistic_ids.map((id) => [id, [{ start: NOW - 60_000, end: NOW, mean: 20.04 }]]));
    },
  };
}

test('a day in quarters of an hour: the mean of what is there, null where nothing is', () => {
  const from = 1_000 * STEP_MS;
  const rows = [{ start: from, mean: 20 }, { start: from + 300_000, mean: 21 }, { start: from + STEP_MS, mean: null }, { start: from + 2 * STEP_MS, mean: 19.96 },
    { start: from - 1, mean: 99 }, { start: from + SPAN_MS, mean: 99 }, { start: 'x', mean: 99 }, null];
  const all = quarters(rows, from);
  assert.equal(all.length, 96);
  assert.deepEqual(all.slice(0, 4), [20.5, null, 20, null]);
  assert.equal(all.filter((v) => v !== null).length, 2);
  assert.ok(quarters(undefined, from).every((v) => v === null));
});

test('only sensors of the air that this caller may see, and no more than six', async () => {
  const ha = house();
  const history = createHistory({ ha, now: () => NOW });
  const answer = await history.read(['sensor.t', 'sensor.t', 'sensor.h', 'sensor.power', 'sensor.bare', 'sensor.unknown', 'light.x', '__proto__', 'constructor'], states);
  assert.deepEqual(Object.keys(answer.series), ['sensor.t', 'sensor.h']);
  assert.equal(answer.series['sensor.t'].values.at(-1), 20);
  assert.equal(answer.step, STEP_MS);
  assert.deepEqual(new Set(ha.asked.map(({ type, period }) => `${type} ${period}`)), new Set(['recorder/statistics_during_period 5minute']));
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`sensor.t${i}`, states['sensor.t']]));
  assert.equal(Object.keys((await history.read(Object.keys(many), many)).series).length, HISTORY_IDS);
});

test('CO2 tells when somebody was in the room: not without the household view', async () => {
  const ha = house();
  const history = createHistory({ ha, now: () => NOW });
  assert.deepEqual(Object.keys((await history.read(['sensor.t', 'sensor.c'], states, false)).series), ['sensor.t']);
  assert.ok(!ha.asked.some((q) => q.statistic_ids.includes('sensor.c')), 'it is not even asked');
  assert.deepEqual(Object.keys((await history.read(['sensor.c'], states, true)).series), ['sensor.c']);
});

test('one question per sensor for five minutes, also when many ask at once; after a failure for half a minute', async () => {
  let at = NOW;
  const ha = house();
  const history = createHistory({ ha, now: () => at });
  await Promise.all(Array.from({ length: 5 }, () => history.read(['sensor.t'], states)));
  assert.equal(ha.asked.length, 1);
  at += 5 * 60_000;
  await history.read(['sensor.t'], states);
  assert.equal(ha.asked.length, 2);
  const broken = house({ fails: true });
  const other = createHistory({ ha: broken, now: () => at });
  assert.equal(await other.read(['sensor.t'], states), null);
  assert.equal(await other.read(['sensor.t'], states), null);
  assert.equal(broken.asked.length, 1);
  at += 30_000;
  await other.read(['sensor.t'], states);
  assert.equal(broken.asked.length, 2);
  assert.deepEqual((await other.read([], states)).series, {}, 'nothing asked is no failure');
});
