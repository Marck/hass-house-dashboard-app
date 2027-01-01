import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHa } from '../../app/backend/ha.js';
import { costIds, createEnergy, flowIds, shapeCosts, shapePrefs, shapeHours, statIds, shapeForecast } from '../../app/backend/energy.js';
import { createHandler } from '../../app/backend/app.js';
import { startFakeHa, TOKEN, DATA } from './fake-ha.js';

const fast = { setTimeout: (f, ms) => setTimeout(f, ms / 100), clearTimeout, setInterval: (f, ms) => setInterval(f, ms / 100), clearInterval };
const quiet = { info() {}, warn() {}, error() {} };
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 10));
  }
};

// Synthetic Energy settings: two grid tariffs (older shape), solar with a forecast,
// gas, water, devices; no battery. Ids are made up.
const PREFS = {
  energy_sources: [
    { type: 'solar', stat_energy_from: 'sensor.solar_total', config_entry_solar_forecast: ['entry_01'] },
    { type: 'grid', flow_from: [{ stat_energy_from: 'sensor.import_t1' }, { stat_energy_from: 'sensor.import_t2' }], flow_to: [{ stat_energy_to: 'sensor.export_t1' }], cost_adjustment_day: 0 },
    { type: 'gas', stat_energy_from: 'sensor.gas_total' },
    { type: 'water', stat_energy_from: 'sensor.water_total', stat_rate: 'sensor.water_flow' },
  ],
  device_consumption: [{ stat_consumption: 'sensor.fridge_energy' }, { stat_consumption: 'sensor.desk_energy', name: 'Desk' }],
};
const MADE = { 'sensor.gas_total': 'sensor.gas_cost', 'sensor.import_t1': 'sensor.import_t1_cost' };
const CHANGE = { 'sensor.gas_cost': 2.34, 'sensor.solar_total': 6.5, 'sensor.import_t1': 1.25, 'sensor.import_t2': 0.75, 'sensor.export_t1': 3.1, 'sensor.gas_total': 1.8, 'sensor.water_total': 0.21, 'sensor.fridge_energy': 0.9 };

test('Energy settings in the current and the older shape, batteries in every power form', () => {
  const shape = shapePrefs({
    energy_sources: [
      { type: 'grid', stat_energy_from: 'sensor.in', stat_energy_to: 'sensor.out', stat_rate: 'sensor.grid_power' },
      { type: 'grid', flow_from: [{ stat_energy_from: 'sensor.in_t1' }], flow_to: [], power: [{ stat_rate: 'sensor.legacy_power' }] },
      { type: 'battery', stat_energy_from: 'sensor.b_out', stat_energy_to: 'sensor.b_in', stat_soc: 'sensor.b_soc', capacity: 10, power_config: { stat_rate_inverted: 'sensor.b_power' } },
      { type: 'battery', stat_energy_from: 'sensor.c_out', stat_energy_to: 'sensor.c_in', power_config: { stat_rate_from: 'sensor.c_dis', stat_rate_to: 'sensor.c_chg' } },
      { type: 'home', stat_energy_to: 'sensor.home_total', stat_rate: 'sensor.home_power' },
    ],
  });
  assert.deepEqual(shape.grid, [
    { import: ['sensor.in'], export: ['sensor.out'], power: { rate: 'sensor.grid_power' } },
    { import: ['sensor.in_t1'], export: [], power: { rate: 'sensor.legacy_power' } },
  ]);
  assert.deepEqual(shape.battery[0], { out: 'sensor.b_out', in: 'sensor.b_in', power: { rate: 'sensor.b_power', inverted: true }, soc: 'sensor.b_soc', capacity: 10 });
  assert.deepEqual(shape.battery[1].power, { from: 'sensor.c_dis', to: 'sensor.c_chg' });
  assert.deepEqual(shape.home, [{ energy: 'sensor.home_total', power: { rate: 'sensor.home_power' } }]);
  assert.deepEqual(shapePrefs(null), { solar: [], grid: [], battery: [], gas: [], water: [], home: [], devices: [] });
});

test('only statistic ids in the entity id format are used; anything else is dropped', () => {
  const shape = shapePrefs({
    energy_sources: [{ type: 'solar', stat_energy_from: 'sensor.a","type":"call_service' }, { type: 'gas', stat_energy_from: 'Sensor.Upper' }, { type: 'water', stat_energy_from: '../etc' }],
    device_consumption: [{ stat_consumption: 'sensor.ok', name: 'x'.repeat(200) }, { stat_consumption: 42 }],
  });
  assert.deepEqual(statIds(shape), ['sensor.ok']);
  assert.equal(shape.devices[0].name.length, 80);
});

test('Energy settings of another shape (something else where a list should be) are left out, never an error', () => {
  const empty = shapePrefs({ energy_sources: [{ type: 'grid' }] });
  for (const odd of [null, 'text', 5, {}, true]) {
    for (const key of ['flow_from', 'flow_to', 'power']) assert.deepEqual(shapePrefs({ energy_sources: [{ type: 'grid', [key]: odd }] }), empty, `${key}: ${JSON.stringify(odd)}`);
  }
});

test('the forecast adds its entries per hour and ignores broken values', () => {
  assert.deepEqual(shapeForecast({ a: { wh_hours: { '2026-11-24T10:00:00+01:00': 300, bad: 5 } }, b: { wh_hours: { '2026-11-24T10:00:00+01:00': 200, '2026-11-24T11:00:00+01:00': 'x' } } }),
    { '2026-11-24T10:00:00+01:00': 500 });
  assert.equal(shapeForecast({}), null);
});

test('costs: the statistic chosen in the Energy settings, else the sensor Home Assistant made for the meter', () => {
  const none = { power: [], feed: [], gas: [], water: [] };
  const made = { 'sensor.in': 'sensor.in_cost', 'sensor.in2': 'sensor.in2_cost', 'sensor.out': 'sensor.out_compensation', 'sensor.gas': 'sensor.gas_cost' };
  const grid = (more = {}) => ({ type: 'grid', stat_energy_from: 'sensor.in', stat_energy_to: 'sensor.out', stat_cost: null, stat_compensation: null, ...more });
  const costs = (sources, m = made) => shapeCosts({ energy_sources: sources }, m);
  assert.deepEqual(costs([grid(), { type: 'gas', stat_energy_from: 'sensor.gas' }]), { ...none, power: ['sensor.in_cost'], feed: ['sensor.out_compensation'], gas: ['sensor.gas_cost'] });
  assert.deepEqual(costs([grid({ stat_cost: 'sensor.own', stat_compensation: 'sensor.own_back' })]), { ...none, power: ['sensor.own'], feed: ['sensor.own_back'] });
  assert.deepEqual(costs([grid(), grid({ stat_energy_from: 'sensor.in2', stat_energy_to: null })]).power, ['sensor.in_cost', 'sensor.in2_cost'], 'every tariff');
  assert.deepEqual(costs([grid(), grid({ stat_energy_from: 'sensor.no_price', stat_energy_to: null })]).power, [], 'one tariff without a price: not half of the costs');
  assert.deepEqual(costs([{ type: 'grid', flow_from: [{ stat_energy_from: 'sensor.in', stat_cost: null }], flow_to: [{ stat_energy_to: 'sensor.out', stat_compensation: 'sensor.back' }] }]), { ...none, power: ['sensor.in_cost'], feed: ['sensor.back'] }, 'the older shape');
  assert.deepEqual(costs([{ type: 'water', stat_energy_from: 'sensor.water' }]), none, 'no price');
  assert.deepEqual(costs([{ type: 'water', stat_energy_from: 'sensor.water' }], { 'sensor.water': 'not an id' }), none);
  assert.deepEqual(costs([grid()], null), none, 'Home Assistant did not say which sensors it made');
  assert.deepEqual(shapeCosts(null, null), none);
});

test('the hours keep numbers of the asked statistics only', () => {
  const rows = [{ start: 1000, end: 2000, change: 0.5 }, { start: 2000, change: null }, { start: 'x', change: 1 }, { start: 3000, change: 0 }, null];
  assert.deepEqual(shapeHours({ 'sensor.a': rows, 'sensor.other': rows, 'sensor.b': 'x' }, ['sensor.a', 'sensor.b', 'sensor.c']), { 'sensor.a': { 1000: 0.5, 3000: 0 } });
  assert.deepEqual(shapeHours(null, ['sensor.a']), {});
  assert.deepEqual(flowIds(shapePrefs(PREFS)), ['sensor.solar_total', 'sensor.import_t1', 'sensor.import_t2', 'sensor.export_t1'], 'no gas, water or devices');
});

test("today's totals come from Home Assistant with fixed parameters, and are served at /api/ha/energy", async () => {
  const data = {
    ...DATA,
    'energy/get_prefs': PREFS,
    'energy/info': { cost_sensors: MADE, solar_forecast_domains: [] },
    'energy/solar_forecast': { entry_01: { wh_hours: { '2026-11-24T12:00:00+01:00': 900 } } },
    'recorder/statistic_during_period': (msg) => (msg.statistic_id in CHANGE ? { change: CHANGE[msg.statistic_id] } : new Error('no_statistics')),
    'recorder/statistics_during_period': (msg) => Object.fromEntries(msg.statistic_ids.map((id) => [id, [{ start: Date.parse(msg.start_time), end: 0, change: 0.5 }]])),
  };
  const fake = await startFakeHa({ data });
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet, timers: fast });
  const energy = createEnergy({ ha, timers: fast, log: quiet });
  const dir = mkdtempSync(join(tmpdir(), 'hhd-energy-'));
  const server = createServer(createHandler({ mode: 'live', root: dir, ha, energy }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path) => new Promise((done) => request({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => done({ status: res.statusCode, body }));
  }).end());
  try {
    assert.equal((await get('/api/ha/energy')).status, 503, 'not loaded yet');
    ha.start();
    energy.start();
    await until(() => energy.snapshot());
    const snap = JSON.parse((await get('/api/ha/energy')).body);
    assert.equal(snap.today['sensor.import_t2'], 0.75);
    assert.equal(snap.today['sensor.desk_energy'], null, 'a statistic without data is unavailable, not 0');
    assert.deepEqual(snap.forecast, { '2026-11-24T12:00:00+01:00': 900 });
    assert.deepEqual(snap.battery, []);
    assert.equal(snap.water[0].rate, 'sensor.water_flow');
    const totals = fake.sent.filter((m) => m.type === 'recorder/statistic_during_period');
    const stats = totals.filter((m) => m.calendar.period === 'day');
    const paid = ['sensor.export_t1', 'sensor.gas_cost', 'sensor.gas_total', 'sensor.import_t1', 'sensor.import_t2', 'sensor.water_total'];
    for (const period of ['month', 'year']) {
      assert.deepEqual(totals.filter((m) => m.calendar.period === period).map((m) => m.statistic_id).sort(), paid, 'only what the costs are made of');
      assert.deepEqual(Object.keys(snap[period]).sort(), paid);
      assert.equal(snap[period]['sensor.gas_cost'], 2.34);
    }
    assert.equal(totals.length, stats.length + 2 * paid.length);
    assert.deepEqual(stats.map((m) => m.statistic_id).sort(), [...statIds(shapePrefs(PREFS)), 'sensor.gas_cost'].sort(), 'only statistics named in the Energy settings, and their costs');
    assert.deepEqual(snap.costs, { power: [], feed: [], gas: ['sensor.gas_cost'], water: [] }, 'only one of the two tariffs has a price');
    assert.equal(snap.today['sensor.gas_cost'], 2.34);
    assert.ok(energy.ids().has('sensor.gas_cost'), 'its state reaches the browser, for the currency');
    for (const m of totals) {
      assert.deepEqual(Object.keys(m).sort(), ['calendar', 'id', 'statistic_id', 'type', 'types', 'units']);
      assert.deepEqual(m.types, ['change']);
      assert.deepEqual(Object.keys(m.calendar), ['period']);
      assert.deepEqual(m.units, { energy: 'kWh', volume: 'm³' });
    }
    const hourly = fake.sent.filter((m) => m.type === 'recorder/statistics_during_period' && m.period === 'hour');
    assert.equal(hourly.length, 1, 'one question for all of them');
    assert.deepEqual(Object.keys(hourly[0]).sort(), ['id', 'period', 'start_time', 'statistic_ids', 'type', 'types', 'units']);
    assert.deepEqual([hourly[0].statistic_ids, hourly[0].period, hourly[0].types], [flowIds(shapePrefs(PREFS)), 'hour', ['change']]);
    const back = Date.now() - Date.parse(hourly[0].start_time);
    assert.ok(back >= 34 * 3_600_000 && back < 40 * 3_600_000 && Date.parse(hourly[0].start_time) % 3_600_000 === 0, 'whole hours, the last whole night included');
    assert.deepEqual(snap.hours['sensor.import_t1'], { [Date.parse(hourly[0].start_time)]: 0.5 });
    assert.ok(!JSON.stringify(snap).includes(TOKEN) && !JSON.stringify(snap).includes(String(fake.port)));
  } finally {
    energy.stop();
    ha.stop();
    server.close();
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a statistic that began this year or last gives its first day, asked once a day; without those days there is no month or year', async () => {
  const day = (y, m, d) => Date.UTC(y, m, d) - 3_600_000; // midnight in a zone one hour ahead of UTC
  const FIRST = { 'sensor.gas_total': day(2026, 2, 12), 'sensor.gas_cost': day(2026, 9, 7), 'sensor.water_total': day(2024, 5, 1), 'sensor.import_t1': day(2026, 0, 1), 'sensor.import_t2': day(2025, 11, 20) };
  const asked = [];
  let broken = false;
  let at = Date.UTC(2026, 11, 30, 12);
  const monthOf = (ms) => { const x = new Date(ms + 3_600_000); return day(x.getUTCFullYear(), x.getUTCMonth(), 1); };
  const ha = {
    command: async (type, p) => {
      if (type === 'energy/get_prefs') return PREFS;
      if (type === 'energy/info') return { cost_sensors: MADE };
      if (type === 'recorder/statistic_during_period') return { change: p.calendar.period === 'day' ? 1 : 10 };
      if (type !== 'recorder/statistics_during_period' || p.period === 'hour') return {};
      if (broken) throw new Error('refused');
      asked.push(p);
      const from = p.period === 'month' ? monthOf(Date.parse(p.start_time)) : Date.parse(p.start_time);
      // Home Assistant leaves out a statistic without rows.
      return Object.fromEntries(p.statistic_ids.filter((s) => FIRST[s]).map((s) => [s, [{ start: Math.max(from, p.period === 'month' ? monthOf(FIRST[s]) : FIRST[s]), change: 1 }]]));
    },
  };
  const load = async () => {
    const energy = createEnergy({ ha, timers: { setTimeout: () => 1, clearTimeout() {} }, now: () => at, log: quiet });
    energy.start();
    await until(() => energy.snapshot());
    return { energy, snap: energy.snapshot() };
  };
  const { energy, snap } = await load();
  assert.deepEqual(snap.since, { 'sensor.gas_total': FIRST['sensor.gas_total'], 'sensor.gas_cost': FIRST['sensor.gas_cost'], 'sensor.import_t1': FIRST['sensor.import_t1'], 'sensor.import_t2': FIRST['sensor.import_t2'] }, 'not what began before last year');
  assert.deepEqual(asked[0].statistic_ids.slice().sort(), costIds({ ...shapePrefs(PREFS), costs: snap.costs }).sort());
  assert.equal(asked[0].start_time, '2024-12-01T00:00:00.000Z', 'from before last year began in any time zone');
  assert.deepEqual(asked.slice(1).map((p) => [p.period, p.statistic_ids.length]), Array(4).fill(['day', 1]));
  assert.ok(asked.slice(1).every((p) => Date.parse(p.end_time) - Date.parse(p.start_time) === 32 * 86_400_000));

  // The next load asks again only for what had nothing yet.
  const before = asked.length;
  energy.stop();
  const last = energy.snapshot();
  energy.start();
  await until(() => energy.snapshot() !== last);
  assert.deepEqual(asked.slice(before).map((p) => p.statistic_ids), [['sensor.export_t1']]);
  // The day after, older days that were added in Home Assistant count.
  FIRST['sensor.gas_cost'] = day(2026, 4, 3);
  at = Date.UTC(2026, 11, 31, 15);
  energy.stop();
  const added = energy.snapshot();
  energy.start();
  await until(() => energy.snapshot() !== added);
  assert.equal(added.since['sensor.gas_cost'], day(2026, 9, 7));
  assert.equal(energy.snapshot().since['sensor.gas_cost'], day(2026, 4, 3));
  // A new year starts over; the last hours of the old one in other time zones still count as the old one.
  at = Date.UTC(2027, 0, 1, 13);
  energy.stop();
  const then = energy.snapshot();
  energy.start();
  await until(() => energy.snapshot() !== then);
  assert.deepEqual(asked.at(-1).statistic_ids, ['sensor.export_t1']);
  assert.deepEqual(energy.snapshot().since, then.since);
  at = Date.UTC(2027, 0, 1, 15);
  energy.stop();
  const next = energy.snapshot();
  energy.start();
  await until(() => energy.snapshot() !== next);
  assert.deepEqual(energy.snapshot().since, { 'sensor.gas_total': FIRST['sensor.gas_total'], 'sensor.gas_cost': day(2026, 4, 3), 'sensor.import_t1': FIRST['sensor.import_t1'] }, 'last year has bars of its own, the year before has not');
  assert.equal(asked.findLast((p) => p.period === 'month').start_time, '2025-12-01T00:00:00.000Z');
  energy.stop();

  broken = true;
  const none = await load();
  assert.deepEqual([none.snap.month, none.snap.year, none.snap.since], [{}, {}, {}], 'a part must not look like a whole year');
  assert.equal(none.snap.today['sensor.gas_cost'], 1, 'today is still there');
  none.energy.stop();
});

test('just after midnight, while Home Assistant has no total of the new day, the last totals stay with their own time', async () => {
  const MIN = 60_000;
  let at = Date.UTC(2026, 11, 31, 22, 57);
  let known = () => 5;
  const waits = [];
  let next = null;
  const ha = { command: async (type, p) => {
    if (type === 'energy/get_prefs') return PREFS;
    return type === 'recorder/statistic_during_period' ? { change: known(p.statistic_id) } : {};
  } };
  const energy = createEnergy({ ha, timers: { setTimeout: (fn, ms) => { waits.push(ms); next = fn; return 1; }, clearTimeout() {} }, now: () => at, log: quiet });
  const load = async (minutes) => {
    at += minutes * MIN;
    const run = next;
    next = null;
    run();
    await until(() => next);
    return energy.snapshot();
  };
  energy.start();
  await until(() => next);
  const last = energy.snapshot();
  assert.deepEqual([last.at, waits.at(-1)], [at, 5 * MIN]);
  known = () => null;
  assert.equal(await load(5), last, 'nothing counted yet: not a house without totals');
  assert.equal(waits.at(-1), MIN, 'and asked again soon');
  known = () => 0.01;
  const first = await load(4);
  assert.deepEqual([first.at, first.today['sensor.import_t1'], first.year['sensor.import_t1'], waits.at(-1)], [at, 0.01, 0.01, 5 * MIN]);
  // One sensor that is away is shown as away, at once; all of them after a quarter of an hour.
  known = (id) => (id === 'sensor.gas_total' ? null : 1);
  assert.equal((await load(5)).today['sensor.gas_total'], null);
  known = () => null;
  assert.equal((await load(14)).today['sensor.import_t1'], 1);
  assert.equal((await load(1)).today['sensor.import_t1'], null);
  assert.equal(waits.at(-1), 5 * MIN);
  energy.stop();
});

test('a read command cannot be turned into another command by its parameters', async () => {
  const fake = await startFakeHa({ data: { ...DATA, 'energy/get_prefs': () => ({}) } });
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet, timers: fast });
  ha.start();
  try {
    await until(() => ha.status().state === 'connected');
    await ha.command('energy/get_prefs', { type: 'call_service', id: 999, domain: 'light' });
    const m = fake.sent.find((x) => x.type === 'energy/get_prefs');
    assert.ok(m && m.id !== 999, 'the id and the type are set last, by the connection');
    assert.ok(!fake.received.includes('call_service'));
  } finally {
    ha.stop();
    await fake.close();
  }
});
