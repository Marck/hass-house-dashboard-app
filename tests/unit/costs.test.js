// Today's costs: where the amounts come from, the fixed costs of a day, and the card. All amounts are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, viewAll } from './helpers.js';
import { currencyOf, costsToday, fixedToday, isMoney } from '../../app/frontend/js/costs.js';
import { CARDS, defaultConfig, edit, normalizeConfig, parseAmount } from '../../app/frontend/js/config.js';
import { buildEnergy, moneySensors } from '../../app/frontend/js/energy-live.js';
import { settingsSheet } from '../../app/frontend/js/views/editor.js';
import { createFixture as synthetic } from '../../app/frontend/js/fixtures/synthetic.js';

const NOW = new Date(2026, 10, 24, 12); // November: 30 days
const AUTO = { solar: 'auto', grid: 'auto', house: 'auto', battSoc: 'auto', battPower: 'auto' };
const money = (s, unit = 'EUR', cls = 'monetary') => ({ s: String(s), a: { unit_of_measurement: unit, ...(cls ? { device_class: cls } : {}) } });
const STATES = {
  'sensor.in1_cost': money(900), 'sensor.in2_cost': money(800), 'sensor.back': money(70), 'sensor.gas_cost': money(400),
  'sensor.my_power': money('4.5'), 'sensor.my_back': money('-0.4', 'EUR', null), 'sensor.my_water': money('unavailable'),
  'sensor.price': money('0.25', 'EUR/kWh'), 'sensor.temp': { s: '20', a: { unit_of_measurement: '°C' } },
};
const SNAP = {
  solar: [], grid: [], battery: [], gas: [], water: [], home: [], devices: [], forecast: null,
  costs: { power: ['sensor.in1_cost', 'sensor.in2_cost'], feed: ['sensor.back'], gas: ['sensor.gas_cost'], water: [] },
  today: { 'sensor.in1_cost': 1, 'sensor.in2_cost': 2.5, 'sensor.back': 0.5, 'sensor.gas_cost': 2 },
};
const MAP = { power: 'auto', feed: 'auto', gas: 'auto', water: 'auto' };
const costs = (map = {}, snap = SNAP) => buildEnergy(snap, STATES, AUTO, {}, NOW, {}, { ...MAP, ...map }).costs;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('automatic takes today\'s change of the Energy settings\' costs, never what they counted since they began', () => {
  assert.deepEqual(costs(), { power: { value: 3.5, currency: 'EUR' }, feed: { value: -0.5, currency: 'EUR' }, gas: { value: 2, currency: 'EUR' } });
  assert.equal(costs({}, { ...SNAP, today: { ...SNAP.today, 'sensor.in2_cost': null } }).power.value, null, 'one tariff unknown: the amount is');
  assert.equal(costs({}, { ...SNAP, today: { ...SNAP.today, 'sensor.back': -0.2 } }).feed.value, 0.2, 'feeding back can cost money');
  assert.deepEqual(costs({}, { ...SNAP, costs: undefined }), {}, 'a backend of before the costs');
  assert.deepEqual(costs({}, null), {});
});

test('a chosen sensor gives its own value; what was fed back is a credit whichever sign it has', () => {
  assert.deepEqual(costs({ power: 'sensor.my_power' }).power, { value: 4.5, currency: 'EUR' });
  assert.equal(costs({ feed: 'sensor.my_back' }).feed.value, -0.4);
  assert.equal(costs({ feed: 'sensor.my_power' }).feed.value, -4.5);
  assert.deepEqual(costs({ water: 'sensor.my_water' }).water, { value: null, currency: 'EUR' }, 'unavailable, not 0');
  assert.deepEqual(costs({ water: 'sensor.gone' }).water, { value: null, currency: '' });
  assert.ok(!('gas' in costs({ gas: null })), 'left out');
});

test('the pickers offer amounts of money only, not prices, nor the sensors that never start again', () => {
  assert.deepEqual(Object.keys(moneySensors(STATES, {}, SNAP.costs.power.concat(SNAP.costs.feed, SNAP.costs.gas))), ['sensor.my_power', 'sensor.my_back', 'sensor.my_water']);
  assert.deepEqual(['€', 'EUR', ' USD ', 'EUR/kWh', 'kWh', '', undefined].map(currencyOf), ['EUR', 'EUR', 'USD', '', '', '', '']);
  assert.ok(isMoney({ unit_of_measurement: 'SEK', device_class: 'monetary' }) && isMoney({ unit_of_measurement: '€' }));
  assert.ok(!isMoney({ unit_of_measurement: 'MCF' }), 'three capitals are not always a currency');
  assert.ok(!isMoney(undefined));
});

test('a typed amount: comma or point, nothing else', () => {
  assert.deepEqual(['12,50', '12.5', '€ 7', '0', '', '  '].map(parseAmount), [12.5, 12.5, 7, 0, null, null]);
  ['-3', '1.234,56', '1e3', 'abc', '12,5,0', '9999999', '100001'].forEach((v) => assert.equal(parseAmount(v), undefined, v));
});

test('the fixed costs of one day add up to the bill over the month and the year; the tax reduction goes off', () => {
  const fixed = (o) => ({ ...defaultConfig(synthetic()).costs.fixed, ...o });
  assert.equal(fixedToday(fixed({}), NOW), null, 'nothing filled in');
  near(fixedToday(fixed({ supply: { amount: 6, per: 'month' } }), NOW), 0.2);
  near(fixedToday(fixed({ supply: { amount: 6.2, per: 'month' } }), new Date(2026, 11, 31, 23)), 0.2);
  near(fixedToday(fixed({ water: { amount: 73, per: 'year' } }), NOW), 0.2);
  near(fixedToday(fixed({ water: { amount: 73.2, per: 'year' } }), new Date(2028, 0, 1)), 0.2);
  near(fixedToday(fixed({ grid: { amount: 1, per: 'day' }, credit: { amount: 365, per: 'year' }, supply: { amount: 15, per: 'month' } }), NOW), 0.5);
  near(fixedToday(fixed({ credit: { amount: 365, per: 'year' } }), NOW), -1);
});

test('the total: every amount and the fixed costs, and none while one is unknown', () => {
  const cfg = defaultConfig(synthetic());
  const at = (c, conf = cfg) => costsToday({ costs: c }, conf, NOW);
  near(at(costs()).total, 5);
  assert.equal(at(costs()).currency, 'EUR');
  const withFixed = structuredClone(cfg);
  withFixed.costs.fixed.grid = { amount: 1, per: 'day' };
  near(at(costs(), withFixed).total, 6);
  assert.equal(at(costs({ water: 'sensor.my_water' })).total, null);
  assert.equal(at({ power: { value: 1, currency: 'EUR' }, gas: { value: 1, currency: 'USD' } }).total, null, 'two currencies cannot be added');
  assert.equal(at({}, withFixed), null, 'fixed costs alone are not what today cost');
  assert.equal(at(undefined), null);
});

test('feed-in costs: per returned kWh or a fixed amount, on their own line, and they can be more than what was fed back brings in', () => {
  const at = (fee, exported = 4, c = costs()) => {
    const cfg = defaultConfig(synthetic());
    cfg.costs.fee = fee;
    return costsToday({ costs: c, energy: { today: { exported } } }, cfg, NOW);
  };
  const line = (r) => r.rows.find((x) => x.slot === 'fee');
  assert.ok(!line(at({ amount: null, per: 'kwh' })), 'not filled in');
  const perKwh = at({ amount: 0.05, per: 'kwh' });
  near(line(perKwh).value, 0.2);
  near(perKwh.total, 5.2);
  assert.deepEqual(perKwh.rows.map((r) => r.slot), ['power', 'feed', 'fee', 'gas'], 'below what was fed back');
  near(at({ amount: 0.2, per: 'kwh' }).total, 5.8);
  near(line(at({ amount: 6, per: 'month' })).value, 0.2);
  near(line(at({ amount: 73, per: 'year' }, null)).value, 0.2);
  assert.equal(line(at({ amount: 0.05, per: 'kwh' }, 0)).value, 0, 'nothing returned costs nothing');
  const unknown = at({ amount: 0.05, per: 'kwh' }, null);
  assert.deepEqual([line(unknown).value, unknown.total], [null, null], 'not known how much was returned');
  assert.equal(at({ amount: 0.05, per: 'kwh' }, 4, {}), null, 'no card for these alone');
  assert.deepEqual(at({ amount: 0.05, per: 'kwh' }, 4, { power: { value: 1, currency: 'EUR' } }).rows.map((r) => r.slot), ['power', 'fee']);
});

test('the card shows with an amount only; while editing it says how to get one; a paired tablet has no way to the settings', () => {
  const card = (state, change = () => {}, lang = 'nl') => {
    const { c } = setup({ lang, state: { view: 'energy', ...state } });
    change(c);
    return (viewAll(c).match(/<section class="card" id="card-costs">[\s\S]*?<\/section>/) || [''])[0];
  };
  const none = (c) => { c.d.costs = {}; };
  assert.equal(card({}, none), '');
  assert.match(card({ edit: true }, none), /Nog geen kosten/);
  const demo = card({});
  assert.match(demo, /<p class="big">€.2,37<\/p>/);
  assert.match(demo, /Teruggeleverd<\/b><small>[^<]*<\/small><\/span><strong>€.-0,29/);
  assert.match(demo, /Gas<\/b><small>1,80.m³/);
  assert.match(demo, /Zonder vaste kosten/);
  const fixed = card({}, (c) => { c.cfg.costs.fixed.grid = { amount: 1, per: 'day' }; });
  assert.match(fixed, /<p class="big">€.3,37<\/p>/);
  assert.match(fixed, /Vaste kosten<\/b><small>voor één dag<\/small><\/span><strong>€.1,00/);
  assert.ok(!fixed.includes('Zonder vaste kosten'));
  assert.ok(!demo.includes('Terugleverkosten'));
  assert.match(card({}, (c) => { c.cfg.costs.fee = { amount: 0.1, per: 'kwh' }; }), /Terugleverkosten<\/b><small>2,9.kWh<\/small><\/span><strong>€.0,29/);
  assert.match(card({}, (c) => { c.cfg.costs.fee = { amount: 0.5, per: 'day' }; }), /Terugleverkosten<\/b><small>voor één dag<\/small><\/span><strong>€.0,50/);
  const away = card({}, (c) => { c.d.costs.gas.value = null; });
  assert.match(away, /Niet beschikbaar/);
  assert.ok(!away.includes('class="big"'), 'no total that misses a part');
  assert.match(demo, /data-action="settings"/);
  const paired = card({ tablet: { name: 'Hall' }, me: { kind: 'device' } });
  assert.ok(paired && !paired.includes('data-action="settings"'));
});

test('a configuration of before the costs gets the card once; hidden stays hidden', () => {
  const d = synthetic();
  const old = structuredClone(defaultConfig(d));
  delete old.costs;
  old.cards.energy = ['consumption', 'balance', 'utilities'];
  const now = normalizeConfig(old, d);
  assert.deepEqual(now.cards.energy, ['consumption', 'balance', 'costs', 'utilities']);
  assert.deepEqual(now.costs, defaultConfig(d).costs);
  assert.ok(edit.hideCard(now, 'energy', 'costs'));
  assert.ok(!normalizeConfig(JSON.parse(JSON.stringify(now)), d).cards.energy.includes('costs'));
  old.cards.energy = ['battery'];
  assert.deepEqual(normalizeConfig(old, d).cards.energy, ['battery', 'costs']);
  assert.ok(CARDS.energy.includes('costs'));
});

test('stored costs are checked: unknown sources, amounts and periods fall back', () => {
  const d = synthetic();
  const raw = { ...defaultConfig(d), costs: { map: { power: null, feed: '<b>', gas: 'sensor.gas_today', other: 'x' }, fixed: { supply: { amount: -5, per: 'week' }, grid: { amount: 12.5, per: 'day' }, water: 'x', credit: { amount: 'NaN' } } } };
  const { costs: c } = normalizeConfig(raw, d);
  assert.deepEqual(c.map, { power: null, feed: 'auto', gas: 'sensor.gas_today', water: 'auto' });
  assert.deepEqual(c.fee, { amount: null, per: 'kwh' });
  const fee = (v) => normalizeConfig({ ...defaultConfig(d), costs: { fee: v } }, d).costs.fee;
  assert.deepEqual(fee({ amount: 0.045, per: 'month' }), { amount: 0.045, per: 'month' });
  assert.deepEqual(fee({ amount: -1, per: 'week' }), { amount: null, per: 'kwh' });
  assert.deepEqual(c.fixed, { supply: { amount: null, per: 'month' }, grid: { amount: 12.5, per: 'day' }, water: { amount: null, per: 'year' }, credit: { amount: null, per: 'year' } });
});

test('the settings: a source per amount, the fixed costs as typed, and a sensor that is gone stays visible', () => {
  const { c } = setup({ lang: 'nl', state: { settingsTab: 'household' } });
  assert.ok(edit.setCostEntity(c.cfg, 'gas', 'sensor.gas_today') && !edit.setCostEntity(c.cfg, 'x', 'auto'));
  assert.ok(edit.setCostEntity(c.cfg, 'water', '') && c.cfg.costs.map.water === null);
  assert.ok(edit.setCostAmount(c.cfg, 'supply', '7,25') && !edit.setCostAmount(c.cfg, 'supply', 'x') && c.cfg.costs.fixed.supply.amount === 7.25);
  assert.ok(edit.setCostPeriod(c.cfg, 'supply', 'day') && !edit.setCostPeriod(c.cfg, 'supply', 'week'));
  assert.ok(edit.setCostAmount(c.cfg, 'fee', '0,045') && edit.setCostPeriod(c.cfg, 'fee', 'year') && edit.setCostPeriod(c.cfg, 'fee', 'kwh'));
  assert.ok(!edit.setCostPeriod(c.cfg, 'supply', 'kwh') && !edit.setCostAmount(c.cfg, 'x', '1'), 'only feed-in costs are per kWh');
  const html = settingsSheet(c);
  assert.match(html, /value="0,045"[^>]*aria-label="Bedrag voor Terugleverkosten"[\s\S]*?<option value="kwh" selected>per kWh/);
  assert.equal(html.split('<option value="kwh"').length, 2);
  assert.match(html, /id="set-costs"/);
  assert.match(html, /value="7,25"[^>]*aria-label="Bedrag voor Vaste leveringskosten"/);
  assert.match(html, /<option value="day" selected>per dag/);
  assert.match(html, /is-missing[\s\S]*?gas_today/);
  assert.match(html, /<b>Stroom<\/b><small>Geen prijs in de energie-instellingen/);
  c.d.moneySensors = { 'sensor.gas_today': { name: 'Gas <today>' } };
  assert.match(settingsSheet(c), /<option value="sensor.gas_today" selected>Gas &lt;today&gt;/);
  c.cfg.cards.energy = [];
  assert.ok(!settingsSheet(c).includes('data-input="cost-amount"'), 'switched off: nothing to fill in');
  assert.ok(edit.setCostAmount(c.cfg, 'supply', '') && c.cfg.costs.fixed.supply.amount === null, 'empty clears it');
});
