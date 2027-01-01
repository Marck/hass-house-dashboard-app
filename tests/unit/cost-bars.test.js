// The bars on the costs card: what each day and month before cost. All amounts are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, viewAll } from './helpers.js';
import { costsIn } from '../../app/frontend/js/costs.js';
import { byDate, costBars, dayKey, monthKey } from '../../app/frontend/js/cost-bars.js';
import { columns, roundTop } from '../../app/frontend/js/charts.js';
import { defaultConfig, edit } from '../../app/frontend/js/config.js';
import { buildEnergy, moneyEntities } from '../../app/frontend/js/energy-live.js';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';

const NOW = new Date(2026, 10, 24, 12); // November: 30 days
const AUTO = { solar: 'auto', grid: 'auto', house: 'auto', battSoc: 'auto', battPower: 'auto' };
const money = (s) => ({ s: String(s), a: { unit_of_measurement: 'EUR', device_class: 'monetary' } });
const STATES = { 'sensor.cost': money(900), 'sensor.back': money(70), 'sensor.own_day': money(3), 'sensor.own_total': money(44), 'sensor.m3': { s: '5', a: { unit_of_measurement: 'm³' } } };
const SNAP = {
  solar: [], battery: [], home: [], devices: [], forecast: null, water: [],
  grid: [{ import: ['sensor.kwh'], export: [] }], gas: [{ energy: 'sensor.m3' }],
  costs: { power: ['sensor.cost'], feed: ['sensor.back'], gas: [], water: [] },
  today: { 'sensor.cost': 2, 'sensor.back': 0.5, 'sensor.kwh': 8, 'sensor.m3': 1 },
  month: { 'sensor.cost': 50, 'sensor.back': 5, 'sensor.kwh': 200, 'sensor.m3': 30 },
  year: { 'sensor.cost': 600, 'sensor.back': 90, 'sensor.kwh': 2400, 'sensor.m3': 300 },
  since: {},
};
const IDS = ['sensor.cost', 'sensor.back', 'sensor.kwh', 'sensor.m3'];
const at = (y, m, day) => new Date(y, m, day).getTime();
/** An answer of the backend: `of(id, date)` for each start, or undefined for no row. */
const rows = (starts, of) => Object.fromEntries(IDS.map((id) => [id, Object.fromEntries(starts.map((t) => [t, of(id, new Date(t))]).filter(([, v]) => v !== undefined))]));
const CHANGE = { 'sensor.cost': 3, 'sensor.back': 1, 'sensor.kwh': 10, 'sensor.m3': 2 };
const flat = (times = 1) => (id) => CHANGE[id] * times;
const DAYS = Array.from({ length: 32 }, (_, i) => at(2026, 10, 24 - i));
const MONTHS = Array.from({ length: 23 }, (_, i) => at(2025, i, 1));
const PAST = Array.from({ length: 24 }, (_, i) => at(2025, 10, i + 1));
const live = (history, snap = SNAP) => ({ ...buildEnergy(snap, STATES, AUTO, {}, NOW), money: moneyEntities(STATES, {}, ['sensor.cost', 'sensor.back']), costHistory: history });
const config = (change = () => {}) => {
  const cfg = defaultConfig(createFixture());
  change(cfg);
  return cfg;
};
const values = (got) => got.bars.map((b) => b.value);

test('a day costs what its statistics changed, and today what the card says', () => {
  const got = costBars(live({ days: rows(DAYS, flat()) }), config(), 'day', NOW);
  assert.equal(got.bars.length, 31);
  assert.deepEqual([got.bars[0].at, got.bars[30].at], [new Date(2026, 9, 25), new Date(2026, 10, 24)]);
  assert.deepEqual(values(got), [...Array(30).fill(2), 1.5], 'electricity less what was fed back');
  assert.deepEqual(got.bars.filter((b) => b.running).map((b) => b.at), [new Date(2026, 10, 24)]);
  assert.equal(got.mean, 2, 'of the whole days, without today');
});

test('prices that were typed and fixed costs count in every bar', () => {
  const cfg = config((c) => {
    assert.ok(edit.setCostSource(c, 'gas', 'typed') && edit.setCostAmount(c, 'gas', '1.5'));
    assert.ok(edit.setCostSource(c, 'fixed.grid', 'typed') && edit.setCostAmount(c, 'fixed.grid', '30'));
  });
  const d = live({ days: rows(DAYS, flat()), months: rows(MONTHS, flat(20)), past: rows(PAST, flat()) });
  const days = costBars(d, cfg, 'day', NOW);
  assert.equal(days.bars[29].value, 2 + 3 + 1, 'a day of a month with 30 days');
  assert.equal(Math.round(days.bars[0].value * 1e6), Math.round((2 + 3 + 30 / 31) * 1e6), 'a day of October');
  const months = costBars(d, cfg, 'month', NOW);
  assert.deepEqual(months.bars.slice(0, 12).map((b) => b.value), Array(12).fill(40 + 60 + 30), 'a whole month has all of its fixed costs');
  assert.equal(months.bars[12].value, costsIn(d, cfg, 'month', NOW).total);
  const { value, end } = costBars(d, cfg, 'month', NOW).past;
  assert.deepEqual([Math.round(value * 1e6) / 1e6, end], [24 * 5 + 24, new Date(2025, 10, 24)]);
});

test('a part that is not known leaves no bar, and is never counted as 0', () => {
  const some = rows(DAYS, (id, t) => (id === 'sensor.back' && t.getDate() === 20 ? undefined : CHANGE[id]));
  const got = costBars(live({ days: some }), config(), 'day', NOW);
  assert.equal(got.bars.find((b) => b.at.getDate() === 20).value, null);
  assert.equal(got.bars.filter((b) => b.value === null).length, 1);
  assert.equal(got.mean, 2);
  assert.equal(costBars(live({ days: {} }), config(), 'day', NOW), null, 'only today: nothing to compare with');
  for (const history of [null, undefined, {}, { months: {} }]) assert.equal(costBars(live(history), config(), 'day', NOW), null);
  assert.equal(costBars({ ...live({ days: rows(DAYS, flat()) }), costOf: null }, config(), 'day', NOW), null);
  const few = costBars(live({ days: rows(DAYS.slice(0, 5), flat()) }), config(), 'day', NOW);
  assert.deepEqual([few.mean, values(few).filter((v) => v !== null).length], [null, 5], 'no average of a few days');
});

test('this year stands beside last year; a month that began halfway says since when, and there is no total to compare with', () => {
  const since = { 'sensor.cost': at(2025, 7, 14) };
  const snap = { ...SNAP, since };
  const months = rows(MONTHS, (id, t) => (id === 'sensor.cost' && t < new Date(2025, 7, 1) ? undefined : CHANGE[id] * 20));
  const got = costBars(live({ months, past: rows(PAST, flat()) }, snap), config(), 'year', NOW);
  assert.deepEqual(got.bars.map((b) => b.value), [...Array(10).fill(40), 45, null], 'December is still to come');
  assert.deepEqual(got.bars.map((b) => b.before.value), [...Array(7).fill(null), ...Array(5).fill(40)]);
  assert.deepEqual(got.bars.map((b) => b.before.since || null), [...Array(7).fill(null), since['sensor.cost'], ...Array(4).fill(null)]);
  assert.equal(got.past, null);
  const whole = costBars(live({ months: rows(MONTHS, flat(20)), past: rows(PAST, flat()) }), config(), 'year', NOW);
  assert.deepEqual(whole.past, { value: 10 * 40 + 24 * 2, end: new Date(2025, 10, 24) });
  assert.equal(costBars(live({ months: rows(MONTHS, flat(20)), past: rows(PAST.slice(1), flat()) }), config(), 'year', NOW).past, null, 'the first day is missing');
});

test('a leap day, and the first day of a year', () => {
  const leap = new Date(2028, 1, 29, 12);
  const starts = (y, m, n) => Array.from({ length: n }, (_, i) => at(y, m, i + 1));
  const of = (now, history) => costBars({ ...buildEnergy(SNAP, STATES, AUTO, {}, now), money: {}, costHistory: history }, config(), 'month', now);
  assert.deepEqual(of(leap, { months: rows([at(2028, 0, 1)], flat()), past: rows(starts(2027, 1, 28), flat()) }).past, { value: 56, end: new Date(2027, 1, 28) });
  const first = of(new Date(2027, 0, 1, 1), { months: rows(MONTHS.concat(at(2026, 11, 1)), flat(20)), past: rows(starts(2026, 0, 1), flat()) });
  assert.deepEqual([first.bars[0].at, first.bars[12].at, first.past.value], [new Date(2026, 0, 1), new Date(2027, 0, 1), 2]);
});

test('a sensor with an amount that the household chose counts with what it changed', () => {
  const cfg = config((c) => {
    assert.ok(edit.setCostSource(c, 'power', 'sensor.own_day'));
    assert.ok(edit.setCostSource(c, 'feed', ''));
  });
  const d = live({ days: { 'sensor.own_day': Object.fromEntries(DAYS.map((t) => [t, 7])) }, months: { 'sensor.own_day': Object.fromEntries(MONTHS.map((t) => [t, 70])) }, past: {} });
  const got = costBars(d, cfg, 'day', NOW);
  assert.deepEqual(values(got), [...Array(30).fill(7), 3], 'today is what the sensor says now');
  assert.deepEqual(values(costBars(d, cfg, 'month', NOW)).slice(0, 12), Array(12).fill(70));
});

test('a row belongs to the day it starts in Home Assistant\'s time zone, also when the browser is in another', () => {
  const hour = 3_600_000;
  for (const off of [-11, -5, 0, 5, 11]) {
    assert.deepEqual(byDate({ a: { [at(2026, 10, 24) + off * hour]: 1 } }, dayKey), { '2026-11-24': { a: 1 } }, `${off} hours`);
    assert.deepEqual(byDate({ a: { [at(2026, 10, 1) + off * hour]: 1 } }, monthKey), { '2026-11': { a: 1 } }, `${off} hours`);
  }
  assert.deepEqual(byDate(null, dayKey), {});
});

test('the chart: a round top, columns under zero for what came back, and a strip to tap for each', () => {
  assert.deepEqual([0, -3, 0.4, 7.1, 10, 12, 41, 99, 100, 830].map(roundTop), [0, 0, 0.4, 8, 10, 20, 50, 100, 100, 1000]);
  const svg = columns([{ value: 4 }, { value: null }, { value: -2, part: true }, { value: 0 }], { on: 2, label: 'x', tap: (i) => `data-n="${i}"` });
  assert.equal(svg.match(/<path /g).length, 2);
  assert.equal(svg.match(/data-n="/g).length, 4);
  assert.match(svg, /class="col is-on is-part"/);
  assert.ok(!/NaN|undefined|Infinity/.test(svg + columns([{ value: null }]) + columns([{ value: 0 }, { value: 0 }])));
  const both = columns([{ value: 4, before: { value: 5 } }, { value: null, before: { value: 3 } }]);
  assert.equal(both.match(/is-before/g).length, 2);
});

test('the card shows them, says one in words, and steps past what is not known', () => {
  const { c } = setup({ lang: 'nl', state: { view: 'energy' } });
  const card = () => viewAll(c).match(/<section class="card" id="card-costs">.*?<\/section>/s)[0];
  assert.match(card(), /De laatste 31 dagen.*Gemiddeld <b>€/s);
  assert.match(card(), /data-action="cost-bar" data-arg="29"[^>]*>/);
  c.s.costBar = 3;
  assert.match(card(), /<p aria-live="polite">(zo|ma|di|wo|do|vr|za) \d+ [a-z]+\.?: <b>/);
  c.s.costSpan = 'year';
  const april = new Date().getMonth() >= 3 ? 'april: <b>[^<]*</b>, vorig jaar <b>' : 'april, vorig jaar <b>'; // still to come: not "unavailable"
  assert.match(card(), new RegExp(`<p aria-live="polite">${april}`));
  assert.match(card(), /is-before/);
  c.s.costBar = 99;
  assert.match(card(), /aria-live="polite">Vorig jaar <b>/);
  c.d.costHistory = null;
  assert.ok(!/cost-bars/.test(card()));
});
