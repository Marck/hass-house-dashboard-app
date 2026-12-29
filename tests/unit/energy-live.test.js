import test from 'node:test';
import assert from 'node:assert/strict';
import { anchors, propertyArt as art } from '../../app/frontend/js/art/property.js';
import { defaultHouse } from '../../app/frontend/js/house.js';
import { buildEnergy, deviceNames, energySensors, lastNight, reading } from '../../app/frontend/js/energy-live.js';
import { acPhase } from '../../app/frontend/js/model.js';
import { climateStatus } from '../../app/frontend/js/views/room.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { LAYOUTS, setup, viewAll } from './helpers.js';

const AUTO = { solar: 'auto', grid: 'auto', house: 'auto', battSoc: 'auto', battPower: 'auto' };
const st = (s, unit, extra = {}) => ({ s: String(s), a: { unit_of_measurement: unit, ...extra } });

// Like a house with solar, two grid tariffs, gas and water and no battery. Synthetic ids.
const SNAP = {
  solar: [{ energy: 'sensor.solar_total', power: null, forecast: true }],
  grid: [{ import: ['sensor.in_t1', 'sensor.in_t2'], export: ['sensor.out_t1'], power: null }],
  battery: [], home: [],
  gas: [{ energy: 'sensor.gas_total', rate: null }],
  water: [{ energy: 'sensor.water_total', rate: 'sensor.water_flow' }],
  devices: [{ energy: 'sensor.a', power: null, name: null }, { energy: 'sensor.b', power: null, name: 'Desk' }, { energy: 'sensor.c', power: null, name: null }, { energy: 'sensor.d', power: null, name: null }],
  today: { 'sensor.solar_total': 6, 'sensor.in_t1': 1, 'sensor.in_t2': 1, 'sensor.out_t1': 4, 'sensor.gas_total': 1.5, 'sensor.water_total': 0.2, 'sensor.a': 0.5, 'sensor.b': 1.2, 'sensor.c': 0.1, 'sensor.d': null },
  forecast: { '2026-11-24T10:00:00': 2000, '2026-11-24T14:00:00': 3000, '2026-11-25T10:00:00': 9000 },
};
const STATES = {
  'sensor.pv_power': st(1500, 'W', { device_class: 'power' }),
  'sensor.grid_power': st(-0.4, 'kW', { device_class: 'power' }),
  'sensor.gas_total': st(1200, 'm³', { device_class: 'gas' }),
  'sensor.water_flow': st(6, 'L/min'),
};
const NOW = new Date('2026-11-24T12:00:00');

test('a house without a battery: totals, shares and power from the chosen sensors', () => {
  const { energy, utilities } = buildEnergy(SNAP, STATES, { ...AUTO, solar: 'sensor.pv_power', grid: 'sensor.grid_power' }, { 'sensor.a': 'Fridge' }, NOW);
  assert.equal(energy.solar, 1500);
  assert.equal(energy.grid, -400, 'kW is converted to W; negative is export');
  assert.equal(energy.house, 1100, 'house = solar + grid when no sensor of its own exists');
  assert.equal(energy.battery, null, 'no battery card without a battery');
  assert.deepEqual(energy.today, { solar: 6, imported: 2, exported: 4, consumed: 4 });
  assert.equal(energy.balance.autarky, 50);
  assert.equal(energy.balance.solarUsed, (100 * 2) / 6);
  assert.equal(energy.balance.forecastTotal, 5, 'only today\'s forecast hours');
  assert.equal(energy.balance.forecastDone, 2);
  assert.deepEqual(energy.consumption.top, [{ name: 'Desk', kwh: 1.2 }, { name: 'Fridge', kwh: 0.5 }, { name: 'sensor.c', kwh: 0.1 }], 'unknown totals are left out');
  assert.deepEqual(utilities.gas, { today: 1.5, unit: 'm³' });
  assert.deepEqual(utilities.water, { today: 0.2, unit: 'm³', flow: { value: 6, unit: 'L/min' } });
});

test('the shares name their kWh: the same solar power is a small part of the use and a large part of the production', () => {
  const today = { 'sensor.solar_total': 3, 'sensor.in_t1': 5, 'sensor.in_t2': 3, 'sensor.out_t1': 1 };
  const { energy } = buildEnergy({ ...SNAP, today }, STATES, AUTO, {}, NOW);
  const { own, solarHome, autarky, solarUsed, consumed } = energy.balance;
  const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a}, not ${b}`);
  near(own, 2, 'used without the grid');
  near(solarHome, own, 'without a battery both are the solar power that stayed at home');
  near(autarky, (100 * own) / consumed, 'a share of the use');
  near(solarUsed, (100 * solarHome) / 3, 'a share of the production');
  assert.ok(autarky <= 20 && solarUsed > 60);
});

test('unavailable is never 0: one missing part makes a total unknown', () => {
  const snap = { ...SNAP, today: { ...SNAP.today, 'sensor.out_t1': null } };
  const states = { ...STATES, 'sensor.pv_power': st('unavailable', 'W', { device_class: 'power' }) };
  const { energy } = buildEnergy(snap, states, { ...AUTO, solar: 'sensor.pv_power', grid: 'sensor.grid_power' }, {}, NOW);
  assert.equal(energy.solar, null);
  assert.equal(energy.house, null);
  assert.equal(energy.today.exported, null);
  assert.equal(energy.today.consumed, null);
  assert.equal(energy.balance.autarky, null);
  assert.equal(energy.balance.solarUsed, null);
  assert.deepEqual([energy.balance.own, energy.balance.solarHome], [null, null]);
  assert.equal(reading({ x: st(5, 'BTU/h') }, 'x'), null, 'an unknown power unit is not guessed');
});

// One row per hour, from a local time: what a meter counted in each.
const HOUR = 3_600_000;
const perHour = (from, list) => Object.fromEntries(list.map((v, i) => [new Date(from).getTime() + i * HOUR, v]));

test('the night is the last one that is over, 22:00 to 06:00 where the house is', () => {
  const at = (now) => { const { start, end } = lastNight(new Date(now)); return [start, end]; };
  const night = (from, to) => [new Date(from).getTime(), new Date(to).getTime()];
  const last = night('2026-11-23T22:00:00', '2026-11-24T06:00:00');
  assert.deepEqual(at('2026-11-24T12:00:00'), last);
  assert.deepEqual(at('2026-11-24T23:30:00'), last, 'a night that has just begun does not count yet');
  assert.deepEqual(at('2026-11-25T03:00:00'), last, 'nor one that is half over');
  assert.deepEqual(at('2026-11-25T06:05:00'), last, 'its last hour is not in the statistics yet');
  assert.deepEqual(at('2026-11-25T06:15:00'), night('2026-11-24T22:00:00', '2026-11-25T06:00:00'));
  assert.deepEqual(at('2026-03-01T12:00:00'), night('2026-02-28T22:00:00', '2026-03-01T06:00:00'), 'over the end of a month');
});

test('the night use adds what came in and leaves out what went out, only between those hours', () => {
  const from = '2026-11-23T20:00:00'; // two hours before, two after
  const hours = {
    'sensor.solar_total': perHour(from, [9, 9, 0, 0, 0, 0, 0, 0, 0, 0.5, 9, 9]),
    'sensor.in_t1': perHour(from, [9, 9, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 9, 9]),
    'sensor.in_t2': perHour(from, Array(12).fill(0)),
    'sensor.out_t1': perHour(from, [9, 9, 0, 0, 0, 0, 0, 0, 0, 0.25, 9, 9]),
  };
  const night = (change = {}, snap = SNAP) => buildEnergy({ ...snap, hours: { ...hours, ...change } }, STATES, AUTO, {}, NOW).energy.balance.night;
  assert.equal(night(), 2 + 0.5 - 0.25);
  assert.equal(night({ 'sensor.solar_total': perHour(from, [9, 9]) }), 1.75, 'an inverter that is off in the dark made nothing');
  assert.equal(night({ 'sensor.solar_total': undefined }), 1.75);
  assert.equal(night({ 'sensor.in_t1': undefined }), null, 'a meter without hours: unknown, not 0');
  const gap = (skip) => Object.fromEntries(Object.entries(hours['sensor.in_t1']).filter((_, i) => i !== skip));
  assert.equal(night({ 'sensor.in_t1': gap(2) }), null, 'the first hour is missing: what it missed before is in the next one');
  assert.equal(night({ 'sensor.in_t1': gap(9) }), null, 'the last hour is missing: what it missed is in the morning');
  assert.equal(night({ 'sensor.in_t1': gap(5) }), 2, 'in between the next hour has it');
  const battery = { ...SNAP, battery: [{ out: 'sensor.b_out', in: 'sensor.b_in', power: null, soc: null, capacity: null }] };
  assert.equal(night({ 'sensor.b_out': perHour(from, Array(12).fill(0.5)), 'sensor.b_in': perHour(from, Array(12).fill(0)) }, battery), 2.25 + 4);
  assert.equal(night({}, battery), null, 'a battery that says nothing');
  assert.equal(buildEnergy(SNAP, STATES, AUTO, {}, NOW).energy.balance.night, null, 'a backend without the hours');
});

test('the daily balance names the night with its times, and leaves it out when it is unknown', () => {
  const card = (night, lang) => {
    const { c } = setup({ lang, state: { view: 'energy' } });
    Object.assign(c.d, buildEnergy(SNAP, STATES, AUTO, {}, NOW));
    c.d.energy.balance.night = night;
    return viewAll(c);
  };
  assert.match(card(1.25, 'nl'), /<b>Nachtverbruik<\/b><small>afgelopen nacht, 22:00 tot 06:00<\/small><\/span><strong>1,3.kWh/);
  assert.match(card(1.25, 'en'), /<b>Night use<\/b><small>last night, 22:00 to 06:00/);
  assert.ok(!card(null, 'en').includes('Night use'));
  assert.ok(viewAll(setup({ state: { view: 'energy' } }).c).includes('Night use'), 'the demo');
});

test('slots: nothing means nothing, auto uses the Energy settings in every power form', () => {
  const snap = {
    ...SNAP,
    grid: [{ import: [], export: [], power: { rate: 'sensor.g', inverted: true } }],
    battery: [{ in: 'sensor.bi', out: 'sensor.bo', power: { from: 'sensor.dis', to: 'sensor.chg' }, soc: 'sensor.soc', capacity: 10 }],
  };
  const states = { 'sensor.g': st(300, 'W'), 'sensor.dis': st(0, 'W'), 'sensor.chg': st(500, 'W'), 'sensor.soc': st(80, '%'), 'sensor.pv_power': st(900, 'W') };
  const auto = buildEnergy(snap, states, AUTO, {}, NOW).energy;
  assert.equal(auto.grid, -300, 'inverted');
  assert.deepEqual(auto.battery, { soc: 80, power: -500, capacity: 10 }, 'charging is negative');
  const off = buildEnergy(snap, states, { ...AUTO, grid: null, battSoc: null, battPower: null, solar: 'sensor.pv_power' }, {}, NOW).energy;
  assert.equal(off.grid, null);
  assert.equal(off.battery, null);
  assert.equal(off.solar, 900);
});

test('without the backend totals nothing is invented', () => {
  const { energy, utilities } = buildEnergy(null, {}, AUTO, {}, NOW);
  assert.deepEqual([energy.house, energy.solar, energy.grid, energy.battery], [null, null, null, null]);
  assert.deepEqual(energy.today, { solar: null, imported: null, exported: null, consumed: null });
  assert.equal(utilities, null);
});

test('the pickers offer power and battery sensors only', () => {
  const list = energySensors({ ...STATES, 'sensor.soc': st(50, '%', { device_class: 'battery' }), 'light.x': st('on', '', { device_class: 'power' }) }, { 'sensor.pv_power': 'Solar now' });
  assert.deepEqual(Object.keys(list).sort(), ['sensor.grid_power', 'sensor.pv_power', 'sensor.soc']);
  assert.equal(list['sensor.pv_power'].name, 'Solar now');
});

test('the live energy screen renders in both languages and every layout, with and without data', () => {
  const full = buildEnergy(SNAP, STATES, { ...AUTO, solar: 'sensor.pv_power', grid: 'sensor.grid_power' }, {}, NOW);
  const empty = buildEnergy(null, {}, AUTO, {}, NOW);
  for (const lang of ['en', 'nl']) {
    for (const layout of LAYOUTS) {
      for (const [name, data] of [['full', full], ['empty', empty]]) {
        const { c, d } = setup({ lang, state: { view: 'energy', layout } });
        Object.assign(d, data);
        const html = viewAll(c);
        const home = viewAll({ ...c, s: { ...c.s, view: 'home' } });
        assert.doesNotMatch(home, /NaN|undefined|null/, `home ${lang} ${layout} ${name}: no battery line without a battery`);
        assert.doesNotMatch(html, /NaN|undefined|null|\{[a-z]+\}/, `${lang} ${layout} ${name}`);
        assert.doesNotMatch(html, /id="card-battery"/, 'no battery, no battery card');
        assert.equal(/id="card-utilities"/.test(html), name === 'full', `${lang} ${layout} ${name}: gas and water only with data`);
      }
    }
  }
});

test('climate: what Home Assistant says the device does wins; a range is shown as a range', () => {
  const base = { on: true, mode: 'heat', current: 22, target: 20, settable: true };
  assert.equal(acPhase(base), 'reached');
  assert.equal(acPhase({ ...base, action: 'heating' }), 'heating');
  assert.equal(acPhase({ ...base, action: 'idle', current: 18 }), 'reached');
  const i18n = createI18n('en');
  const c = { t: i18n.t, f: i18n };
  assert.equal(climateStatus(c, { ...base, target: undefined, settable: false, range: [19, 24] }), 'Keeps it between 19.0° and 24.0°');
});

test('every odd state Home Assistant can send is no reading', () => {
  for (const value of ['unavailable', 'unknown', '', ' ', 'None', 'nan', 'NaN', 'inf', '-inf', 'Infinity', '1e999', 'abc', '0x10', '1,5']) {
    assert.equal(reading({ x: st(value, 'W') }, 'x'), null, value);
    const { energy } = buildEnergy(SNAP, { 'sensor.pv_power': st(value, 'W') }, { ...AUTO, solar: 'sensor.pv_power' }, {}, NOW);
    assert.equal(energy.solar, null, value);
  }
  assert.equal(reading({ x: { s: '12', a: null } }, 'x'), null, 'no unit, no reading');
  assert.equal(reading({ x: st(' 1.5e3 ', 'W') }, 'x'), 1500);
});

test('without a power sensor the artwork shows today\'s totals, labelled as today\'s, and says where to pick sensors', () => {
  const noPower = buildEnergy(SNAP, {}, AUTO, {}, NOW);
  assert.equal(noPower.energy.house, null);
  assert.equal(noPower.energy.solar, null);
  const withPower = buildEnergy(SNAP, STATES, { ...AUTO, solar: 'sensor.pv_power', grid: 'sensor.grid_power' }, {}, NOW);
  for (const lang of ['en', 'nl']) {
    const view = (data) => {
      const { c, d } = setup({ lang, state: { view: 'energy', layout: 'tablet' } });
      Object.assign(d, data);
      return { html: viewAll(c), t: c.t };
    };
    const { html, t } = view(noPower);
    const callouts = html.match(/<button[^>]*class="callout[\s\S]*?<\/button>/g) || [];
    assert.equal(callouts.length, 2, `${lang}: house and sun`);
    assert.ok(callouts.every((b) => /kWh/.test(b)), 'in kWh');
    assert.ok(html.includes(t('energy.houseToday')) && html.includes(t('energy.solarToday')), 'labelled as today');
    assert.ok(html.includes(t('energy.noPower')), 'and where to pick a power sensor');
    const live = view(withPower);
    assert.ok(!live.html.includes(live.t('energy.solarToday')) && !live.html.includes(live.t('energy.noPower')), 'with power sensors, watts and no hint');
  }
});

test('the biggest users go by the name of the device, not of its meter', () => {
  const registry = {
    deviceNames: { d1: 'Dryer', d2: 'Heat pump' },
    entities: [
      { id: 'sensor.a', name: 'Summation delivered', device: 'd1' }, { id: 'sensor.b', name: 'Summation delivered', device: 'd2' },
      { id: 'sensor.c', name: 'Summation delivered', device: 'd2' }, { id: 'sensor.d', name: 'Old', device: 'gone' }, { id: 'sensor.e', name: 'Loose' },
    ],
  };
  const devices = deviceNames(registry);
  assert.deepEqual(devices, { 'sensor.a': 'Dryer', 'sensor.b': 'Heat pump', 'sensor.c': 'Heat pump' });
  assert.deepEqual(deviceNames(null), {});
  const names = { 'sensor.a': 'Dryer Summation delivered', 'sensor.b': 'Heat pump Day', 'sensor.c': 'Heat pump Night' };
  const top = (list, today) => buildEnergy({ ...SNAP, devices: list, today }, STATES, AUTO, names, NOW, devices).energy.consumption.top.map((x) => x.name);
  const dev = (energy, name = null) => ({ energy, power: null, name });
  assert.deepEqual(top([dev('sensor.a'), dev('sensor.b')], { 'sensor.a': 2, 'sensor.b': 1 }), ['Dryer', 'Heat pump']);
  assert.deepEqual(top([dev('sensor.a'), dev('sensor.b'), dev('sensor.c')], { 'sensor.a': 3, 'sensor.b': 2, 'sensor.c': 1 }), ['Dryer', 'Heat pump Day', 'Heat pump Night'], 'two meters of one device stay apart');
  assert.deepEqual(top([dev('sensor.a', 'Laundry')], { 'sensor.a': 3 }), ['Laundry'], 'the name from the Energy settings wins');
});

test('the drawing has only what the house has, and no line without a label', () => {
  const count = (html, re) => (html.match(re) || []).length;
  const propertyArt = (label, shown) => art(label, defaultHouse(), shown);
  const all = propertyArt('x');
  assert.equal(count(all, /class="art-leader"/g), Object.keys(anchors(defaultHouse())).length, 'the demo has everything');
  const some = propertyArt('x', ['house', 'solar']);
  assert.equal(count(some, /class="art-leader"/g), 2);
  assert.equal(count(some, /class="art-leader-dot"/g), 2);
  for (const part of ['art-battery', 'art-generator', 'art-water', 'is-store']) {
    assert.ok(all.includes(part), part);
    assert.ok(!some.includes(part), part);
  }
  assert.ok(some.includes('class="art-flow"'));
  assert.ok(!propertyArt('x', ['house']).includes('art-flow'), 'no solar panels, no line from the sun');
  assert.ok(propertyArt('x', ['house', 'solar', 'battery']).includes('is-store'));
  assert.ok(propertyArt('x', ['zone_02']).includes('art-water'));
  // On the screen: as many lines as callouts, live and in the demo.
  const { d, c } = setup({ state: { view: 'energy' } });
  const lines = () => { const html = viewAll(c); return [count(html, /class="art-leader"/g), count(html, /class="callout[ "]/g)]; };
  assert.deepEqual(lines(), [6, 6]);
  Object.assign(d, buildEnergy(SNAP, STATES, AUTO, {}, NOW));
  const [n, callouts] = lines();
  assert.ok(callouts > 0 && callouts < 6);
  assert.equal(n, callouts);
});
