import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { defaultConfig, edit, homePlace, normalizeConfig, wasteCalendar } from '../../app/frontend/js/config.js';
import { applyConfig, attention, BATTERY_LOW, GONE_LONG_S, OPEN_LONG_S } from '../../app/frontend/js/model.js';
import { applyStates, buildLive } from '../../app/frontend/js/live.js';
import { wasteCalendar as serverWaste } from '../../app/backend/calendar.js';
import { context } from '../../app/frontend/js/views/app.js';
import { homeView } from '../../app/frontend/js/views/home.js';
import { render, setup } from './helpers.js';

// A made-up house in which every kind of thing that needs a look is there once, beside things that look like it and are not.
const T = 2_000_000_000;
const entity = (id, name, more = {}) => ({ id, domain: id.split('.')[0], name, area: null, hidden: false, ...more });
const REGISTRY = {
  floors: [{ id: 'ground', name: 'Ground', level: 0 }],
  areas: [{ id: 'hall', name: 'Hall', floor: 'ground' }, { id: 'garden', name: 'Garden', floor: null }],
  devices: 5,
  deviceNames: { dev_sensor: 'Garden sensor', dev_valve: 'Hall radiator', dev_plug: 'Hall plug' },
  entities: [
    entity('sensor.garden_battery', 'Garden sensor Battery', { area: 'garden', device: 'dev_sensor', category: 'diagnostic' }),
    entity('sensor.phone_battery', 'Phone Battery', { category: 'diagnostic', phone: true }),
    entity('sensor.full_battery', 'Full Battery', { category: 'diagnostic' }),
    entity('sensor.silent_battery', 'Silent Battery', { category: 'diagnostic' }),
    entity('sensor.hidden_battery', 'Hidden Battery', { category: 'diagnostic', hidden: true }),
    entity('binary_sensor.valve_alarm', 'Hall radiator Valve alarm', { area: 'hall', device: 'dev_valve', category: 'diagnostic' }),
    entity('binary_sensor.smoke', 'Smoke sensor', { area: 'hall' }),
    entity('binary_sensor.leak', 'Leak sensor'),
    entity('binary_sensor.door', 'Front door', { area: 'hall' }),
    entity('binary_sensor.window', 'Window', { area: 'hall' }),
    entity('switch.plug', 'Plug', { area: 'hall', device: 'dev_plug' }),
    entity('light.plug', 'Plug light', { area: 'hall', device: 'dev_plug' }),
    entity('light.just_gone', 'Just gone', { area: 'hall' }),
    entity('media_player.off', 'Speaker', { area: 'hall' }),
  ],
};
const cls = (c) => ({ device_class: c });
const STATES = {
  'sensor.garden_battery': { s: '11', a: cls('battery'), lc: T - 9000 },
  'sensor.phone_battery': { s: '3', a: cls('battery'), lc: T },
  'sensor.full_battery': { s: '90', a: cls('battery'), lc: T },
  'sensor.silent_battery': { s: 'unknown', a: cls('battery'), lc: T },
  'sensor.hidden_battery': { s: '1', a: cls('battery'), lc: T },
  'binary_sensor.valve_alarm': { s: 'on', a: cls('problem'), lc: T - 60 },
  'binary_sensor.smoke': { s: 'on', a: cls('smoke'), lc: T - 60 },
  'binary_sensor.leak': { s: 'unavailable', a: cls('moisture'), lc: T - 90_000 },
  'binary_sensor.door': { s: 'on', a: cls('door'), lc: T - OPEN_LONG_S },
  'binary_sensor.window': { s: 'on', a: cls('window'), lc: T - OPEN_LONG_S + 5 },
  'switch.plug': { s: 'unavailable', a: {}, lc: T - GONE_LONG_S },
  'light.plug': { s: 'unavailable', a: {}, lc: T - GONE_LONG_S },
  'light.just_gone': { s: 'unavailable', a: {}, lc: T - GONE_LONG_S + 5 },
  'media_player.off': { s: 'unavailable', a: {}, lc: T - 90_000 },
};
const inRoom = (area) => (area === 'hall' ? 'hall' : null);
function house(states = STATES) {
  const d = createFixture();
  buildLive(d, REGISTRY, JSON.parse(JSON.stringify(states)));
  const cfg = defaultConfig(d);
  applyConfig(d, cfg);
  return { d, cfg };
}
const brief = (items) => items.map((i) => [i.kind, i.id]);

test('what needs a look, the most urgent first; what is fine, silent, hidden or a phone is not in it', () => {
  const { d } = house();
  const items = attention(d, inRoom, T);
  assert.deepEqual(brief(items), [
    ['alarm', 'binary_sensor.smoke'], ['problem', 'binary_sensor.valve_alarm'], ['open', 'binary_sensor.door'],
    ['battery', 'sensor.garden_battery'], ['gone', 'switch.plug'],
  ]);
  const [, valve, , battery, plug] = items;
  assert.deepEqual([valve.name, valve.part, valve.room], ['Hall radiator', 'Valve alarm', 'hall'], 'the device, and which of its sensors');
  assert.deepEqual([battery.name, battery.level, battery.room], ['Garden sensor', 11, null], 'an area without a room leads nowhere');
  assert.equal(plug.name, 'Hall plug', 'one line for a device with two entities');
});

test('it follows the states: gone when it is over, and the limits are where they say', () => {
  const { d } = house();
  const now = (states) => { applyStates(d, states, T); return brief(attention(d, inRoom, T)); };
  assert.ok(!now({ 'binary_sensor.smoke': { s: 'off', a: cls('smoke'), lc: T } }).some(([, id]) => id === 'binary_sensor.smoke'));
  assert.ok(!now({ 'sensor.garden_battery': { s: String(BATTERY_LOW), a: cls('battery'), lc: T } }).some(([kind]) => kind === 'battery'), 'exactly at the limit is still fine');
  assert.ok(now({ 'sensor.garden_battery': { s: String(BATTERY_LOW - 1), a: cls('battery'), lc: T } }).some(([kind]) => kind === 'battery'));
  assert.ok(!now({ 'binary_sensor.door': { s: 'off', a: cls('door'), lc: T } }).some(([kind]) => kind === 'open'));
  assert.ok(!now({ 'switch.plug': { s: 'on', a: {}, lc: T }, 'light.plug': { s: 'on', a: {}, lc: T } }).some(([kind]) => kind === 'gone'));
  assert.deepEqual(attention({}, inRoom, T), [], 'a house that has not loaded');
});

test('"ignore when offline" and "do not report" each do what they say', () => {
  const { d, cfg } = house();
  edit.setEntityOption(cfg, 'switch.plug', 'ignoreOffline', true);
  edit.setEntityOption(cfg, 'light.plug', 'ignoreOffline', true);
  edit.setEntityOption(cfg, 'sensor.garden_battery', 'quiet', true);
  applyConfig(d, cfg);
  const items = attention(d, inRoom, T);
  assert.ok(!items.some((i) => i.kind === 'gone'));
  assert.equal(items.find((i) => i.kind === 'battery').quiet, true, 'still known, so it can be put back');
});

/** The home screen of that house, with the clock of the page at T. */
function draw({ d, cfg }, state = {}, lang = 'en') {
  const real = Date.now;
  Date.now = () => T * 1000;
  try { return homeView(context({ ...setup().s, lang, ...state }, d, createI18n(lang), cfg)); } finally { Date.now = real; }
}
const card = (html) => (html.match(/<section class="card mini" id="card-attention">.*?<\/section>/s) || [''])[0];

test('the card: a line per thing, a room to open, nothing when all is well', () => {
  const h = house();
  const html = card(draw(h));
  for (const text of ['Smoke', 'Hall radiator', 'Valve alarm', 'Front door', 'Garden sensor', 'Battery 11%', 'Hall plug']) assert.ok(html.includes(text), text);
  assert.match(html, /<button type="button" class="attn-row is-alarm" data-action="room" data-arg="hall"/);
  assert.ok(html.indexOf('Smoke') < html.indexOf('Garden sensor'), 'the danger first');
  assert.match(card(draw(h, {}, 'nl')), /Batterij 11%/);
  applyStates(h.d, Object.fromEntries(Object.entries(STATES).map(([id, st]) => [id, { ...st, s: st.a.device_class === 'battery' ? '100' : 'off', lc: T }])), T);
  assert.ok(!draw(h).includes('card-attention'), 'no empty card');
  assert.ok(!draw(h).includes('slot-attention'), 'and no empty place for it');
});

test('while editing, what is not reported is in the list too, with a switch', () => {
  const h = house();
  edit.setEntityOption(h.cfg, 'sensor.garden_battery', 'quiet', true);
  applyConfig(h.d, h.cfg);
  assert.ok(!card(draw(h)).includes('Garden sensor'));
  const editing = card(draw(h, { edit: true }));
  assert.match(editing, /aria-checked="false" aria-label="Report Garden sensor" data-action="attn-quiet" data-arg="sensor\.garden_battery"/);
  assert.match(editing, /aria-checked="true" aria-label="Report Hall radiator"/);
  const device = card(draw(h, { edit: true, me: { kind: 'device', name: 'x' } }));
  assert.ok(!device.includes('attn-quiet'), 'a paired device changes nothing');
});

test('many silent devices are one line until somebody asks which', () => {
  const many = Array.from({ length: 12 }, (_, i) => `switch.s${i}`);
  const d = createFixture();
  buildLive(d, { ...REGISTRY, entities: many.map((id) => entity(id, `Socket ${id.slice(8)}`, { area: 'hall' })) }, Object.fromEntries(many.map((id) => [id, { s: 'unavailable', a: {}, lc: T - 90_000 }])));
  const cfg = defaultConfig(d);
  applyConfig(d, cfg);
  const short = card(draw({ d, cfg }));
  assert.match(short, /12 devices do not answer/);
  assert.equal((short.match(/class="attn-row/g) || []).length, 1);
  const all = card(draw({ d, cfg }, { attnAll: true }));
  assert.equal((all.match(/class="attn-row/g) || []).length, 12);
  assert.match(all, /Show less/);
});

test('the attention card and the appliances join a column that is there and never make one', () => {
  const { cfg } = setup();
  assert.equal(homePlace(cfg, 'attention'), 'right');
  cfg.places = { lights: 'left', music: 'left' };
  assert.deepEqual([homePlace(cfg, 'attention'), homePlace(cfg, 'machines')], ['left', 'left']);
  cfg.places = { lights: 'below', music: 'top' };
  assert.equal(homePlace(cfg, 'attention'), 'top');
  assert.equal(homePlace(cfg, 'machines'), 'under');
  cfg.places.machines = 'left';
  assert.equal(homePlace(cfg, 'attention'), 'left', 'a column somebody made counts, whatever is in it');
  cfg.places.attention = 'right';
  assert.equal(homePlace(normalizeConfig(cfg, setup().d), 'attention'), 'right', 'a chosen place counts');
});

test('the demo\'s own waste is gone before the first answer, which may come before the house itself', () => {
  const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
  const cleared = main.indexOf('d.waste = [];');
  assert.ok(cleared > 0 && cleared < main.indexOf('    loadWaste();\n'), 'cleared first, asked after');
  const d = createFixture();
  d.waste = [{ date: '2030-01-01', title: 'Paper' }];
  buildLive(d, REGISTRY, STATES);
  assert.equal(d.waste.length, 1, 'building the house keeps an answer that was first');
});

test('waste: today and tomorrow on the evening card, from the calendar the household chose or the one found', () => {
  const day = (n) => { const x = new Date(); const y = new Date(x.getFullYear(), x.getMonth(), x.getDate() + n); return `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`; };
  const waste = [{ date: day(0), title: 'Glass <b>' }, { date: day(1), title: 'Paper' }, { date: day(1), title: 'Plastic' }, { date: day(2), title: 'Residual' }];
  const html = (tweak = () => {}) => render({ tweak: (cfg, d) => { d.waste = waste; tweak(cfg); } });
  assert.match(html(), /Collected today: Glass &lt;b&gt;/);
  assert.match(html(), /Collected tomorrow: Paper, Plastic/);
  assert.ok(!html().includes('Residual'), 'the day after tomorrow waits');
  assert.ok(!html((cfg) => edit.setWaste(cfg, null)).includes('Collected'), 'switched off');
  const list = [{ id: 'calendar.family' }, { id: 'calendar.waste_town' }, { id: 'calendar.recycling' }];
  for (const [choice, want] of [[undefined, 'calendar.waste_town'], ['auto', 'calendar.waste_town'], ['calendar.family', 'calendar.family'], ['calendar.gone', null], [null, null]]) {
    assert.equal(wasteCalendar(choice, list), want, String(choice));
    assert.equal(serverWaste(choice, list), want, `the server finds the same: ${choice}`);
  }
  assert.equal(wasteCalendar(undefined, list.slice(0, 1)), null);
  const { d, cfg } = setup();
  for (const value of ['calendar.family', null]) {
    assert.ok(edit.setWaste(cfg, value));
    assert.equal(normalizeConfig(JSON.parse(JSON.stringify(cfg)), d).calendar.waste, value, 'kept');
  }
  assert.ok(!edit.setWaste(cfg, '../x'));
  edit.setWaste(cfg, 'auto');
  assert.ok(!('waste' in normalizeConfig(cfg, d).calendar));
});
