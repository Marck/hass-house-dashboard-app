// The costs of today, this month and this year: where the amounts come from, the fixed costs, and the card. All amounts are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, viewAll } from './helpers.js';
import { costChoices, costsIn, currencyOf, fixedIn, moneyOf, periodIn, spanDays, spanStart } from '../../app/frontend/js/costs.js';
import { CARDS, COST_KEYS, COST_PERIODS, costSpan, defaultConfig, edit, normalizeConfig, parseAmount } from '../../app/frontend/js/config.js';
import { buildEnergy, moneyEntities } from '../../app/frontend/js/energy-live.js';
import { settingsSheet } from '../../app/frontend/js/views/editor.js';
import { spanText } from '../../app/frontend/js/views/energy.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { createFixture as synthetic } from '../../app/frontend/js/fixtures/synthetic.js';

const NOW = new Date(2026, 10, 24, 12); // November: 30 days
const AUTO = { solar: 'auto', grid: 'auto', house: 'auto', battSoc: 'auto', battPower: 'auto' };
const money = (s, unit = 'EUR', cls = 'monetary') => ({ s: String(s), a: { unit_of_measurement: unit, ...(cls ? { device_class: cls } : {}) } });
const helper = (s, unit, name) => ({ s: String(s), a: { unit_of_measurement: unit, friendly_name: name } });
const STATES = {
  'sensor.in1_cost': money(900), 'sensor.in2_cost': money(800), 'sensor.back': money(70), 'sensor.gas_cost': money(400),
  'sensor.my_power': money('4.5'), 'sensor.my_back': money('-0.4', 'EUR', null), 'sensor.my_water': money('unavailable'),
  'sensor.price': money('0.25', 'EUR/kWh'), 'sensor.temp': { s: '20', a: { unit_of_measurement: '°C' } },
  'input_number.gas_price': helper(1.5, '€/m³', 'Gas price'), 'input_number.back_price': helper(0.1, 'EUR/kWh', 'Back price'),
  'input_number.standing': helper(73, 'EUR', 'Standing charge per year'), 'input_number.grid': helper(30, 'EUR/month', 'Grid'),
  'input_number.gone': helper('unknown', 'EUR', 'Gone'), 'input_number.hours': helper(7, 'h', 'Hours'),
};
const SNAP = {
  solar: [], battery: [], home: [], devices: [], forecast: null,
  grid: [{ import: ['sensor.kwh_in'], export: ['sensor.kwh_out'] }], gas: [{ energy: 'sensor.m3_gas' }], water: [],
  costs: { power: ['sensor.in1_cost', 'sensor.in2_cost'], feed: ['sensor.back'], gas: ['sensor.gas_cost'], water: [] },
  today: { 'sensor.in1_cost': 1, 'sensor.in2_cost': 2.5, 'sensor.back': 0.5, 'sensor.gas_cost': 2, 'sensor.kwh_in': 10, 'sensor.kwh_out': 4, 'sensor.m3_gas': 2 },
  month: { 'sensor.in1_cost': 20, 'sensor.in2_cost': 50, 'sensor.back': 6, 'sensor.gas_cost': 40, 'sensor.kwh_in': 240, 'sensor.kwh_out': 60, 'sensor.m3_gas': 30 },
  year: { 'sensor.in1_cost': 300, 'sensor.in2_cost': 400, 'sensor.back': 90, 'sensor.gas_cost': 500, 'sensor.kwh_in': 2500, 'sensor.kwh_out': 900, 'sensor.m3_gas': 400 },
  since: {},
};
const TOTALS = Object.values(SNAP.costs).flat();
const STATES_ALL = { ...STATES, 'sensor.m3_gas': { s: '5', a: { unit_of_measurement: 'm³' } } };
/** The live values a snapshot gives. */
const live = (snap = SNAP) => ({ ...buildEnergy(snap, STATES_ALL, AUTO, {}, NOW), money: moneyEntities(STATES, {}, TOTALS) });
const costs = (snap, span = 'day') => live(snap).costs[span];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** The costs of a span with some sources changed: { key: 'auto' | '' | 'typed:<amount>' | id }. */
const spent = (span, sources = {}, d = live(), change = () => {}) => {
  const cfg = defaultConfig(synthetic());
  Object.entries(sources).forEach(([key, v]) => {
    const [from, amount] = v.split(':');
    assert.ok(edit.setCostSource(cfg, key, from));
    if (amount) assert.ok(edit.setCostAmount(cfg, key, amount));
  });
  change(cfg);
  return costsIn(d, cfg, span, NOW);
};
const today = (sources, d) => spent('day', sources, d);
const line = (r, slot) => r.rows.find((x) => x.slot === slot);

test('automatic takes today\'s change of the Energy settings\' costs, never what they counted since they began', () => {
  assert.deepEqual(costs(), { power: { value: 3.5, currency: 'EUR' }, feed: { value: -0.5, currency: 'EUR' }, gas: { value: 2, currency: 'EUR' } });
  assert.equal(costs({ ...SNAP, today: { ...SNAP.today, 'sensor.in2_cost': null } }).power.value, null, 'one tariff unknown: the amount is');
  assert.equal(costs({ ...SNAP, today: { ...SNAP.today, 'sensor.back': -0.2 } }).feed.value, 0.2, 'feeding back can cost money');
  assert.deepEqual(costs({ ...SNAP, costs: undefined }), {}, 'a backend of before the costs');
  assert.deepEqual(costs(null), {});
});

test('a chosen sensor gives its own value; what was fed back is a credit whichever sign it has', () => {
  assert.deepEqual(line(today({ power: 'sensor.my_power' }), 'power'), { slot: 'power', value: 4.5, currency: 'EUR' });
  assert.equal(line(today({ feed: 'sensor.my_back' }), 'feed').value, -0.4);
  assert.equal(line(today({ feed: 'sensor.my_power' }), 'feed').value, -4.5);
  assert.equal(line(today({ water: 'sensor.my_water' }), 'water').value, null, 'unavailable, not 0');
  assert.equal(line(today({ water: 'sensor.gone' }), 'water').value, null);
  assert.ok(!line(today({ gas: '' }), 'gas'), 'left out');
  assert.equal(line(today({ power: 'sensor.in1_cost' }), 'power').value, 900, 'chosen before the Energy settings used it: still its value');
});

test('a helper or a typed amount with a price counts times what the meter says of today', () => {
  near(line(today({ power: 'sensor.price' }), 'power').value, 2.5);
  near(line(today({ power: 'typed:0,30' }), 'power').value, 3);
  near(line(today({ feed: 'input_number.back_price' }), 'feed').value, -0.4);
  near(line(today({ feed: 'typed:0,2' }), 'feed').value, -0.8);
  near(line(today({ gas: 'input_number.gas_price' }), 'gas').value, 3);
  near(line(today({ gas: 'typed:1' }), 'gas').value, 2);
  near(today({ power: 'typed:0,30', feed: 'typed:0,2', gas: 'typed:1' }).total, 3 - 0.8 + 2);
  assert.equal(today({ power: 'typed:0,30', feed: 'typed:0,2', gas: 'typed:1' }).currency, 'EUR', 'the currency of the other helpers');
  assert.ok(!line(today({ power: 'typed' }), 'power'), 'nothing filled in yet: left out');
  assert.equal(line(today({ water: 'typed:1' }), 'water').value, null, 'no water meter: not known, not 0');
  assert.equal(line(today({ gas: 'input_number.back_price' }), 'gas').value, null, 'a price per kWh does not fit m³');
  assert.equal(line(today({ power: 'typed:0,30' }, live({ ...SNAP, today: {} })), 'power').value, null, 'the meter is unknown');
});

test('a unit says whether it is an amount or a price; other units and other helpers are nothing', () => {
  assert.deepEqual(['€', 'EUR', ' USD ', 'EUR/kWh', 'kWh', '', undefined].map(currencyOf), ['EUR', 'EUR', 'USD', '', '', '', '']);
  const per = (unit) => (moneyOf({ unit_of_measurement: unit }) || {}).per;
  assert.deepEqual(['EUR', 'EUR/kWh', '€/m³', '€ / m3', 'EUR/day', 'EUR/maand', '€/jaar'].map(per), [null, 'kwh', 'm3', 'm3', 'day', 'month', 'year']);
  ['kWh', 'MCF', 'm³/h', 'EUR/MWh', 'EUR/kWh/h', 'EUR/toString', '', undefined].forEach((u) => assert.equal(moneyOf({ unit_of_measurement: u }), null, String(u)));
  assert.equal(moneyOf(undefined), null);
  assert.deepEqual(moneyOf({ unit_of_measurement: 'XAF', device_class: 'monetary' }), { currency: 'XAF', per: null });
  const all = moneyEntities(STATES, {}, TOTALS);
  assert.ok(!('input_number.hours' in all) && !('sensor.temp' in all));
  assert.deepEqual(all['input_number.gone'], { name: 'Gone', value: null, currency: 'EUR', per: null });
});

test('each picker offers what fits: a price per the meter\'s unit or an amount of today, helpers first', () => {
  const d = live();
  const offered = (key) => costChoices(d, key).map((m) => m.id);
  assert.deepEqual(offered('power'), ['input_number.back_price', 'sensor.my_back', 'sensor.my_power', 'sensor.my_water', 'sensor.price']);
  assert.deepEqual(offered('gas'), ['input_number.gas_price', 'sensor.my_back', 'sensor.my_power', 'sensor.my_water']);
  assert.deepEqual(offered('water'), offered('gas'), 'without a meter: per m³');
  assert.ok(offered('fee').includes('input_number.back_price') && offered('fee').includes('input_number.standing'));
  assert.deepEqual(offered('fixed.grid').filter((id) => id.startsWith('input_')), ['input_number.gone', 'input_number.grid', 'input_number.standing']);
  COST_KEYS.forEach((key) => assert.ok(!offered(key).some((id) => TOTALS.includes(id)), 'never the sensors that do not start again'));
  assert.deepEqual(costChoices({}, 'power'), []);
});

test('the fixed costs and the feed-in costs can come from a helper; its unit or its name says the period', () => {
  near(line(today({ 'fixed.grid': 'input_number.grid' }), 'fixed').value, 1);
  near(line(today({ 'fixed.water': 'input_number.standing', 'fixed.supply': 'typed:6' }), 'fixed').value, 0.4);
  near(line(today({ 'fixed.credit': 'input_number.standing' }), 'fixed').value, -0.2);
  near(line(today({ fee: 'input_number.back_price' }), 'fee').value, 0.4);
  const gone = today({ 'fixed.grid': 'input_number.gone' });
  assert.deepEqual([line(gone, 'fixed').value, gone.total], [null, null], 'unavailable: no total that misses a part');
  assert.equal(line(today({ fee: 'input_number.nothing' }), 'fee').value, null);
  assert.deepEqual(['Water - Standing charge per year', 'input_number.power_supply_day', 'Vast bedrag per maand', 'Gas price', 'Daily cost per month', ''].map(periodIn), ['year', 'day', 'month', null, null, null]);
  const cfg = defaultConfig(synthetic());
  assert.ok(edit.setCostSource(cfg, 'fixed.supply', 'input_number.x', 'day') && cfg.costs.fixed.supply.per === 'day');
  assert.ok(edit.setCostSource(cfg, 'fixed.supply', 'input_number.y', null) && cfg.costs.fixed.supply.per === 'day', 'nothing known: as it was');
  assert.ok(edit.setCostSource(cfg, 'fixed.supply', 'typed') && cfg.costs.fixed.supply.entity === null);
});

test('a typed amount: comma or point, nothing else', () => {
  assert.deepEqual(['12,50', '12.5', '€ 7', '0', '', '  '].map(parseAmount), [12.5, 12.5, 7, 0, null, null]);
  ['-3', '1.234,56', '1e3', 'abc', '12,5,0', '9999999', '100001'].forEach((v) => assert.equal(parseAmount(v), undefined, v));
});

test('the fixed costs of one day add up to the bill over the month and the year; the tax reduction goes off', () => {
  const fixed = (o) => ({ ...defaultConfig(synthetic()).costs.fixed, ...o });
  const day = (costsOf, now) => fixedIn({}, costsOf, 'day', now).value;
  assert.equal(fixedIn({}, fixed({}), 'day', NOW), null, 'nothing filled in');
  near(day(fixed({ supply: { amount: 6, per: 'month' } }), NOW), 0.2);
  near(day(fixed({ supply: { amount: 6.2, per: 'month' } }), new Date(2026, 11, 31, 23)), 0.2);
  near(day(fixed({ water: { amount: 73, per: 'year' } }), NOW), 0.2);
  near(day(fixed({ water: { amount: 73.2, per: 'year' } }), new Date(2028, 0, 1)), 0.2);
  near(day(fixed({ grid: { amount: 1, per: 'day' }, credit: { amount: 365, per: 'year' }, supply: { amount: 15, per: 'month' } }), NOW), 0.5);
  near(day(fixed({ credit: { amount: 365, per: 'year' } }), NOW), -1);
});

test('the total: every amount and the fixed costs, and none while one is unknown', () => {
  near(today().total, 5);
  assert.equal(today().currency, 'EUR');
  near(today({ 'fixed.supply': 'typed:30' }).total, 6);
  assert.equal(today({ water: 'sensor.my_water' }).total, null);
  const d = { costs: { day: { power: { value: 1, currency: 'EUR' }, gas: { value: 1, currency: 'USD' } } } };
  assert.equal(today({}, d).total, null, 'two currencies cannot be added');
  assert.equal(today({ 'fixed.grid': 'typed:30' }, { costs: {} }), null, 'fixed costs alone are not what today cost');
  assert.equal(today({}, {}), null);
});

test('feed-in costs: per returned kWh or a fixed amount, on their own line, and they can be more than what was fed back brings in', () => {
  const at = (fee, d = live()) => {
    const cfg = defaultConfig(synthetic());
    Object.assign(cfg.costs.fee, fee);
    return costsIn(d, cfg, 'day', NOW);
  };
  const returned = (kwh) => live({ ...SNAP, today: { ...SNAP.today, 'sensor.kwh_out': kwh } });
  const fee = (r) => line(r, 'fee');
  assert.ok(!fee(at({ amount: null })), 'not filled in');
  const perKwh = at({ amount: 0.05 });
  near(fee(perKwh).value, 0.2);
  near(perKwh.total, 5.2);
  assert.deepEqual(perKwh.rows.map((r) => r.slot), ['power', 'feed', 'fee', 'gas'], 'below what was fed back');
  near(at({ amount: 0.2 }).total, 5.8);
  near(fee(at({ amount: 6, per: 'month' })).value, 0.2);
  near(fee(at({ amount: 73, per: 'year' }, returned(null))).value, 0.2);
  assert.equal(fee(at({ amount: 0.05 }, returned(0))).value, 0, 'nothing returned costs nothing');
  const unknown = at({ amount: 0.05 }, returned(null));
  assert.deepEqual([fee(unknown).value, unknown.total], [null, null], 'not known how much was returned');
  assert.equal(at({ amount: 0.05 }, { ...live(), costs: {} }), null, 'no card for these alone');
  assert.deepEqual(at({ amount: 0.05 }, { ...live(), costs: { day: { power: { value: 1, currency: 'EUR' } } } }).rows.map((r) => r.slot), ['power', 'fee']);
});

test('this month and this year: automatic, a price and the feed-in costs count what that span used', () => {
  assert.deepEqual([costs(SNAP, 'month').power.value, costs(SNAP, 'year').feed.value], [70, -90]);
  near(spent('month').total, 70 - 6 + 40);
  near(spent('year').total, 700 - 90 + 500);
  near(line(spent('month', { power: 'typed:0,30' }), 'power').value, 72);
  near(line(spent('year', { gas: 'input_number.gas_price', feed: 'typed:0,1' }), 'gas').value, 600);
  near(line(spent('year', { fee: 'typed:0,02' }), 'fee').value, 18);
  assert.ok(line(spent('month', { power: 'typed:0,30' }), 'power').now && !line(today({ power: 'typed:0,30' }), 'power').now, 'one price for all of it: said, except for today');
  assert.ok(!line(spent('month'), 'power').now, 'Home Assistant knows what the price was');
  const old = live({ ...SNAP, month: undefined, year: undefined, since: undefined });
  assert.deepEqual([spent('month', {}, old).total, line(spent('year', {}, old), 'gas').value, spent('day', {}, old).total], [null, null, 5], 'not known is not 0');
});

test('a sensor with an amount counts one span only and says so in the others', () => {
  const month = (cfg) => { assert.ok(edit.setCostPeriod(cfg, 'power', 'month')); };
  const own = { power: 'sensor.my_power' };
  assert.equal(line(spent('month', own, live(), month), 'power').value, 4.5);
  ['day', 'year'].forEach((span) => {
    const r = spent(span, own, live(), month);
    assert.deepEqual([line(r, 'power').value, line(r, 'power').only, r.total], [null, 'month', null], span);
  });
  const cfg = defaultConfig(synthetic());
  edit.setCostSource(cfg, 'power', 'sensor.x', 'month');
  assert.equal(costSpan(cfg, 'power'), 'month', 'from its name');
  edit.setCostSource(cfg, 'power', 'sensor.y', null);
  assert.equal(costSpan(cfg, 'power'), 'day', 'another sensor starts again');
});

test('a meter or a price that began during the span is said, with its first day', () => {
  const at = (month, day) => new Date(2026, month, day).getTime();
  const d = live({ ...SNAP, since: { 'sensor.kwh_in': at(2, 12), 'sensor.in1_cost': at(10, 20), 'sensor.in2_cost': at(10, 3), 'sensor.m3_gas': at(10, 1) } });
  assert.deepEqual(['day', 'month', 'year'].map((span) => line(spent(span, {}, d), 'power').since), [undefined, at(10, 20), at(10, 20)], 'the latest of its tariffs');
  assert.deepEqual(['day', 'month', 'year'].map((span) => line(spent(span, { power: 'typed:0,30' }, d), 'power').since), [undefined, undefined, at(2, 12)]);
  assert.deepEqual(['month', 'year'].map((span) => line(spent(span, { gas: 'typed:1' }, d), 'gas').since), [undefined, at(10, 1)], 'from the first day of the month is all of it');
  assert.ok(!line(spent('year', {}, d), 'feed').since);
});

test('fixed costs of a month and a year: every day until now, today included', () => {
  const fixed = (span, amount, per, now = NOW) => fixedIn({}, { ...defaultConfig(synthetic()).costs.fixed, supply: { amount, per } }, span, now).value;
  near(fixed('month', 1, 'day'), 24);
  near(fixed('month', 30, 'month'), 24);
  near(fixed('month', 365, 'year'), 24);
  near(fixed('year', 1, 'day'), 328);
  near(fixed('year', 365, 'year'), 328);
  near(fixed('year', 30, 'month'), 324);
  near(fixed('year', 30, 'month', new Date(2026, 11, 31, 23)), 360);
  near(fixed('year', 366, 'year', new Date(2028, 11, 31)), 366);
  COST_PERIODS.forEach((span) => near(fixed(span, 31, 'month', new Date(2027, 0, 1)), 1));
  // Every day of a year, over the clock changes: one more than the day before.
  for (let i = 0; i < 365; i += 1) assert.equal(spanDays('year', new Date(2026, 0, 1 + i, 12)), i + 1);
  assert.deepEqual(COST_PERIODS.map((span) => spanStart(span, NOW).getTime()), [new Date(2026, 10, 24), new Date(2026, 10, 1), new Date(2026, 0, 1)].map(Number));
});

test('the card names its span and its days, and a row what it counts', () => {
  const text = (lang, span, now) => { const f = createI18n(lang); return spanText({ t: f.t, f }, span, now); };
  assert.deepEqual(COST_PERIODS.map((span) => text('nl', span, NOW)), ['24 november', '1 t/m 24 november', '1 jan t/m 24 nov 2026']);
  assert.deepEqual(COST_PERIODS.map((span) => text('en', span, NOW)), ['24 November', '1 to 24 November', '1 Jan to 24 Nov 2026']);
  assert.deepEqual(COST_PERIODS.map((span) => text('nl', span, new Date(2027, 0, 1))), ['1 januari', '1 januari', '1 jan 2027']);
  const card = (costSpan_, change = () => {}) => {
    const { c } = setup({ lang: 'nl', state: { view: 'energy', costSpan: costSpan_ } });
    change(c);
    return viewAll(c).match(/<section class="card" id="card-costs">[\s\S]*?<\/section>/)[0];
  };
  const on = (html) => (html.match(/seg-item is-on" aria-pressed="true" data-action="cost-span" data-arg="(\w+)"/) || [])[1];
  assert.deepEqual([undefined, 'month', 'year', 'week'].map((v) => on(card(v))), ['day', 'month', 'year', 'day']);
  assert.match(card('month'), /<p class="big">€.64,10<\/p>/);
  assert.match(card('month'), /Gas<\/b><small>48,00.m³<\/small>/);
  const since = new Date(new Date().getFullYear(), 0, 2).getTime();
  const late = card('year', (c) => { c.d.costs.year.gas.since = since; });
  assert.match(late, /Gas<\/b><small>vanaf 2 jan<\/small>/, 'its m³ are of more days than the amount');
  assert.match(late, /niet alles over deze hele periode/);
  assert.match(card('year', (c) => { c.d.costs.year.gas.since = since; c.d.used.year.gas.since = since; }), /<small>610,00.m³, vanaf 2 jan<\/small>/);
  assert.match(card('year', (c) => { edit.setCostSource(c.cfg, 'gas', 'typed'); edit.setCostAmount(c.cfg, 'gas', '1'); }), /610,00.m³, met de prijs van nu<\/small><\/span><strong>€.610,00/);
  const own = card('day', (c) => { edit.setCostSource(c.cfg, 'water', 'sensor.water_cost_today', 'month'); });
  assert.match(own, /Water<\/b><small>Je sensor telt alleen deze maand<\/small><\/span><strong>-</);
  assert.ok(!own.includes('class="big"'));
  assert.match(card('month', (c) => { Object.assign(c.cfg.costs.fixed.grid, { amount: 1, per: 'day' }); }), /Vaste kosten<\/b><small>voor \d+ dag(en)?<\/small>/);
});

test('the amounts keep the day they were counted on: after midnight, yesterday\'s totals are not of the new day, month or year', () => {
  const began = new Date(2026, 7, 18).getTime();
  const built = (at) => buildEnergy({ ...SNAP, since: { 'sensor.m3_gas': began }, ...(at ? { at: at.getTime() } : {}) }, STATES_ALL, AUTO, {}, new Date(2027, 0, 1, 0, 3));
  const late = built(new Date(2026, 11, 31, 23, 58));
  assert.equal(late.used.year.gas.since, began, 'still the old year, that began before the meter');
  assert.equal(built(new Date(2027, 0, 1, 0, 6)).used.year.gas.since, undefined);
  assert.equal(built(null).countedAt.getFullYear(), 2027, 'a backend that does not say when');
  const { c } = setup({ lang: 'nl', state: { view: 'energy', costSpan: 'year' } });
  c.d.countedAt = late.countedAt;
  Object.assign(c.cfg.costs.fixed.grid, { amount: 1, per: 'day' });
  const card = viewAll(c).match(/<section class="card" id="card-costs">[\s\S]*?<\/section>/)[0];
  assert.match(card, /1 jan t\/m 31 dec 2026/);
  assert.match(card, /voor 365 dagen/);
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
  const fixed = card({}, (c) => { Object.assign(c.cfg.costs.fixed.grid, { amount: 1, per: 'day' }); });
  assert.match(fixed, /<p class="big">€.3,37<\/p>/);
  assert.match(fixed, /Vaste kosten<\/b><small>voor één dag<\/small><\/span><strong>€.1,00/);
  assert.ok(!fixed.includes('Zonder vaste kosten'));
  assert.ok(!demo.includes('Terugleverkosten'));
  assert.match(card({}, (c) => { Object.assign(c.cfg.costs.fee, { amount: 0.1, per: 'kwh' }); }), /Terugleverkosten<\/b><small>2,9.kWh<\/small><\/span><strong>€.0,29/);
  assert.match(card({}, (c) => { Object.assign(c.cfg.costs.fee, { amount: 0.5, per: 'day' }); }), /Terugleverkosten<\/b><small>voor één dag<\/small><\/span><strong>€.0,50/);
  const away = card({}, (c) => { c.d.costs.day.gas.value = null; });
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
  const raw = { ...defaultConfig(d), costs: { map: { power: null, feed: '<b>', gas: 'sensor.gas_today', water: { amount: 1.2, x: 1 }, other: 'x' }, fixed: { supply: { amount: -5, per: 'week' }, grid: { amount: 12.5, per: 'day', entity: 'input_number.grid' }, water: 'x', credit: { amount: 'NaN' } } } };
  const { costs: c } = normalizeConfig(raw, d);
  assert.deepEqual(c.map, { power: null, feed: 'auto', gas: 'sensor.gas_today', water: { amount: 1.2 } });
  assert.deepEqual(c.span, { power: 'day', feed: 'day', gas: 'day', water: 'day' }, 'as v0.33 saved it: a sensor counts today');
  assert.deepEqual(normalizeConfig({ ...raw, costs: { span: { gas: 'month', power: 'week', x: 'day' } } }, d).costs.span, { power: 'day', feed: 'day', gas: 'month', water: 'day' });
  assert.deepEqual(c.fee, { amount: null, per: 'kwh', entity: null });
  const fee = (v) => normalizeConfig({ ...defaultConfig(d), costs: { fee: v } }, d).costs.fee;
  assert.deepEqual(fee({ amount: 0.045, per: 'month', entity: '<b>' }), { amount: 0.045, per: 'month', entity: null }, 'as v0.31 saved it');
  assert.deepEqual(fee({ amount: -1, per: 'week' }), { amount: null, per: 'kwh', entity: null });
  assert.deepEqual(normalizeConfig({ ...defaultConfig(d), costs: { map: { gas: { amount: 'x' } } } }, d).costs.map.gas, { amount: null });
  assert.deepEqual(c.fixed, { supply: { amount: null, per: 'month', entity: null }, grid: { amount: 12.5, per: 'day', entity: 'input_number.grid' }, water: { amount: null, per: 'year', entity: null }, credit: { amount: null, per: 'year', entity: null } });
});

test('the settings: every cost is typed or comes from Home Assistant, and a sensor that is gone stays visible', () => {
  const { c } = setup({ lang: 'nl', state: { settingsTab: 'household' } });
  c.d.costs = {};
  const item = (key) => settingsSheet(c).split('<li ').find((li) => li.includes(`data-input="cost-from" data-arg="${key}"`));
  COST_KEYS.forEach((key) => {
    assert.match(item(key), /<option value="typed"[^>]*>Hier invullen/, key);
    assert.match(item(key), /<option value="(input_number|sensor)\./, `${key} offers Home Assistant`);
    assert.ok(edit.setCostSource(c.cfg, key, 'typed') && edit.setCostAmount(c.cfg, key, '7,25'));
    assert.match(item(key), /data-input="cost-amount"/, key);
    assert.match(item(key), /value="7,25"/, key);
  });
  assert.ok(!edit.setCostSource(c.cfg, 'x', 'auto') && !edit.setCostAmount(c.cfg, 'supply', '1') && !edit.setCostAmount(c.cfg, 'power', 'x'));
  assert.ok(edit.setCostSource(c.cfg, 'power', 'typed') && c.cfg.costs.map.power.amount === 7.25, 'choosing it again keeps the price');
  assert.match(item('power'), /Deze prijs maal het verbruik<[\s\S]*per kWh/);
  assert.match(item('feed'), /maal wat is teruggeleverd/);
  assert.match(item('gas'), /per m³/);
  assert.ok(!item('gas').includes('cost-per'), 'a price follows the meter');
  assert.ok(edit.setCostPeriod(c.cfg, 'fixed.supply', 'day') && !edit.setCostPeriod(c.cfg, 'fixed.supply', 'week') && !edit.setCostPeriod(c.cfg, 'power', 'kwh'));
  assert.ok(edit.setCostPeriod(c.cfg, 'fee', 'year') && edit.setCostPeriod(c.cfg, 'fee', 'kwh') && !edit.setCostPeriod(c.cfg, 'fixed.supply', 'kwh'), 'only feed-in costs are per kWh');
  assert.match(item('fixed.supply'), /<option value="day" selected>per dag/);
  assert.match(item('fee'), /<option value="kwh" selected>per kWh/);

  c.d.money['input_number.power_price'].value = 0.26167;
  assert.ok(edit.setCostSource(c.cfg, 'power', 'input_number.power_price'));
  assert.match(item('power'), /Nu €.0,26167 per kWh/);
  assert.ok(!item('power').includes('cost-amount'));
  assert.ok(edit.setCostSource(c.cfg, 'fixed.grid', 'input_number.grid_charge', 'month'));
  assert.match(item('fixed.grid'), /Nu €.30,00 per maand[\s\S]*data-input="cost-per"/);
  c.d.money['input_number.grid_charge'].per = 'year';
  assert.ok(!item('fixed.grid').includes('cost-per'), 'its unit names the period');
  assert.match(item('fixed.grid'), /per jaar/);
  assert.ok(edit.setCostSource(c.cfg, 'water', 'sensor.water_cost_today'));
  assert.match(item('water'), /Nu €.0,32 per dag[\s\S]*alleen bij Vandaag[\s\S]*data-input="cost-per"/);
  assert.ok(edit.setCostPeriod(c.cfg, 'water', 'month'));
  assert.match(item('water'), /Nu €.0,32 per maand[\s\S]*alleen bij Deze maand[\s\S]*<option value="month" selected>/);
  c.d.money['sensor.water_cost_today'].value = null;
  assert.match(item('water'), /Niet beschikbaar/);

  assert.ok(edit.setCostSource(c.cfg, 'gas', 'sensor.gas_today'));
  assert.match(item('gas'), /is-missing[\s\S]*?gas_today/);
  c.d.money['sensor.gas_today'] = { name: 'Gas <today>', value: 1, currency: 'EUR', per: null };
  assert.match(item('gas'), /<option value="sensor.gas_today" selected>Gas &lt;today&gt;/);
  assert.ok(edit.setCostSource(c.cfg, 'power', 'auto'));
  assert.match(item('power'), /Geen prijs in de energie-instellingen/);
  assert.ok(edit.setCostSource(c.cfg, 'power', '') && c.cfg.costs.map.power === null);
  assert.ok(edit.setCostAmount(c.cfg, 'fixed.supply', '') && c.cfg.costs.fixed.supply.amount === null, 'empty clears it');
  c.cfg.cards.energy = [];
  assert.ok(!settingsSheet(c).includes('data-input="cost-from"'), 'switched off: nothing to fill in');
});
