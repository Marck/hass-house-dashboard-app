// Missing and odd data (owner, 2026-12-31): what is not known is said, or left out, in its own place. It is never made
// up, never shown as "off" or "closed", and never stops the rest of the dashboard.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DIAG, LAYOUTS, render, setup, viewAll } from './helpers.js';
import { attempt, failures } from '../../app/frontend/js/attempt.js';
import { cleanLabel, defaultConfig } from '../../app/frontend/js/config.js';
import { buildEnergy } from '../../app/frontend/js/energy-live.js';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { buildLive } from '../../app/frontend/js/live.js';
import { applyConfig, homeSummary } from '../../app/frontend/js/model.js';
import { appView, context } from '../../app/frontend/js/views/app.js';

const ENTITIES = [['light.a'], ['light.b'], ['switch.s'], ['climate.ac'], ['media_player.m'], ['binary_sensor.door'], ['binary_sensor.window'], ['sensor.temp']];
const REGISTRY = {
  floors: [{ id: 'ground', name: 'Ground', level: 0 }], devices: 1, areas: [{ id: 'living', name: 'Living room', floor: 'ground' }],
  entities: ENTITIES.map(([id]) => ({ id, domain: id.split('.')[0], name: `Name of ${id}`, area: 'living', hidden: false })),
};
const DOOR = { device_class: 'door' };
const STATES = {
  'light.a': { s: 'off', a: {} }, 'light.b': { s: 'off', a: {} }, 'switch.s': { s: 'off', a: {} },
  'climate.ac': { s: 'cool', a: { hvac_modes: ['off', 'cool'], current_temperature: 24, temperature: 21, min_temp: 16, max_temp: 30 } },
  'media_player.m': { s: 'paused', a: { supported_features: 4 } }, 'binary_sensor.door': { s: 'off', a: DOOR }, 'binary_sensor.window': { s: 'off', a: DOOR },
  'sensor.temp': { s: '20', a: { device_class: 'temperature' } },
};
const GONE = { s: 'unavailable', a: {} };

/** A live house with these states changed (undefined: Home Assistant names the entity but gives no state). */
function house(change = {}, registry = REGISTRY) {
  const d = createFixture();
  buildLive(d, registry, JSON.parse(JSON.stringify({ ...STATES, ...change })));
  d.week = null;
  Object.assign(d, { waste: [], forecast: null, sunLeft: null, machines: [], parcels: null, demoFavs: [], demoHelpers: [], helpers: [] });
  const cfg = defaultConfig(d);
  d.energy = buildEnergy(null, {}, cfg.energy.map).energy; // as main.js does: never the demo's
  applyConfig(d, cfg);
  const { s } = setup();
  const draw = (state = {}) => viewAll(context({ ...s, floor: 'ground', ...state }, d, createI18n('en'), cfg));
  return { d, cfg, draw };
}
const room = { room: 'living' };
const ODD = /undefined|NaN|\[object|Infinity|Invalid Date|null/;

/** Breaks something on purpose: what went wrong is given back, and the console stays quiet. */
function broken(t, run) {
  t.mock.method(console, 'error', () => {});
  const out = run();
  const names = [...failures.keys()];
  failures.clear();
  return { out, names, said: console.error.mock.callCount() };
}
afterEach((t) => t.mock && t.mock.restoreAll());

test('attempt: what fails gives the instead, is noted once per name, and tells the console the first time only', (t) => {
  assert.equal(attempt('fine', () => 5), 5);
  t.mock.method(console, 'error', () => {});
  for (let i = 0; i < 3; i += 1) assert.equal(attempt('bad', () => { throw new Error('made up'); }, () => 'instead'), 'instead');
  assert.deepEqual([failures.size, failures.get('bad').message, failures.get('bad').times], [1, 'made up', 3]);
  assert.equal(console.error.mock.callCount(), 1);
  for (let i = 0; i < 50; i += 1) attempt(`other ${i}`, () => { throw new Error('made up'); });
  assert.ok(failures.size <= 20, 'the list does not grow for ever');
  failures.clear();
});

test('a card that cannot be drawn says so in its place; the other cards, the navigation and the lock go on', (t) => {
  for (const layout of LAYOUTS) {
    const { c, d } = setup({ state: { layout } });
    Object.defineProperty(d, 'tonight', { get() { throw new Error('made up'); } });
    const { out, names } = broken(t, () => appView(c));
    assert.deepEqual(names, ['home/tonight'], layout);
    assert.equal(out.match(/is-broken/g).length, 1);
    assert.ok(out.includes('This part cannot be shown') && out.includes('href="#/energy"') && out.includes('Lights and climate') && out.includes('id="main"'));
    t.mock.restoreAll();
  }
});

test('a sheet that cannot be drawn can still be closed, and the settings list what went wrong', (t) => {
  const { c, s } = setup();
  Object.defineProperty(s, 'settings', { value: true });
  Object.defineProperty(s, 'settingsTab', { get() { throw new Error('made up'); } });
  const { out, names } = broken(t, () => appView(c));
  assert.deepEqual(names, ['settings']);
  assert.match(out, /role="dialog"[\s\S]*data-action="close-sheet"/);
  const listed = render({ state: { settings: true, settingsTab: 'care', diag: DIAG, failed: [{ name: 'home/tonight', message: 'made <up>', times: 2, at: 1_800_000_000_000 }] } });
  assert.ok(listed.includes('home/tonight') && listed.includes('made &lt;up&gt;') && !listed.includes('made <up>'));
});

test('an entity Home Assistant names but gives no state is unavailable, and stops nothing', () => {
  for (const [id] of ENTITIES) {
    const { d, draw } = house({ [id]: undefined });
    for (const html of [draw(), draw(room), draw({ view: 'energy' })]) assert.ok(html.length > 500 && !ODD.test(html.replace(/<[^>]*>/g, ' ')), id);
    if (id === 'light.a') assert.equal(d.lights[id].reachable, false);
  }
});

test('names, titles and temperatures that are no text or number never reach the screen as such', () => {
  for (const odd of [5, {}, [], true, null]) {
    const a = { friendly_name: odd, media_title: odd, media_artist: odd, fan_modes: [odd], hvac_modes: [odd, 'cool'], temperature: odd, current_temperature: odd };
    const { draw } = house(Object.fromEntries(ENTITIES.map(([id]) => [id, { s: STATES[id].s, a: { ...STATES[id].a, ...a } }])));
    for (const html of [draw(), draw(room)]) assert.ok(!ODD.test(html), JSON.stringify(odd));
  }
});

test('climate: no slider without a target temperature, and never an impossible range or step', () => {
  const none = house({ 'climate.ac': { s: 'cool', a: { ...STATES['climate.ac'].a, temperature: null } } }).draw(room);
  assert.ok(!/<input type="range"[^>]*climate/.test(none) && !ODD.test(none));
  assert.ok(none.includes('No target temperature in this mode.'));
  for (const [min, max, step] of [[30, 16, 0.5], [16, 16, 0.5], [16, 1e9, 0.5], [16, 30, 0], [16, 30, -1], ['a', null, 'b']]) {
    const { d, draw } = house({ 'climate.ac': { s: 'cool', a: { ...STATES['climate.ac'].a, min_temp: min, max_temp: max, target_temp_step: step } } });
    const ac = d.climate['climate.ac'];
    assert.ok(ac.max > ac.min && ac.max - ac.min <= 200 && ac.step > 0, `${min} to ${max} by ${step}`);
    assert.ok(!ODD.test(draw(room)));
  }
});

test('a door sensor that does not answer is never "closed"', () => {
  assert.ok(house().draw().includes('All doors closed'));
  for (const s of ['unavailable', 'unknown']) {
    const { d, draw } = house({ 'binary_sensor.door': { s, a: DOOR } });
    assert.deepEqual([homeSummary(d).doorsUnknown, homeSummary(d).doorsOpen], [['living'], []]);
    for (const layout of LAYOUTS) assert.ok(!/doors closed/i.test(draw({ layout })) && draw({ layout }).includes('1 door sensor is not reporting'), layout);
    assert.match(draw(room), /<b class="">unknown<\/b>/);
  }
});

test('a room with several doors and windows shows the open one, whichever comes first', () => {
  for (const [door, window, want] of [['off', 'on', 'open'], ['on', 'off', 'open'], ['off', 'unavailable', 'unknown'], ['unavailable', 'on', 'open'], ['off', 'off', 'closed']]) {
    const { d } = house({ 'binary_sensor.door': { s: door, a: DOOR }, 'binary_sensor.window': { s: window, a: DOOR } });
    const { open, unknown } = d.rooms.living.door;
    assert.equal(open ? 'open' : unknown ? 'unknown' : 'closed', want, `${door} and ${window}`);
  }
});

test('lights and climate: "off everywhere" only when every lamp says so; nothing about what the house does not have', () => {
  assert.ok(house().draw().includes('Off everywhere.'));
  const gone = house({ 'light.a': GONE, 'climate.ac': { ...GONE, a: STATES['climate.ac'].a } }).draw();
  assert.ok(!gone.includes('Off everywhere.') && gone.includes('1 light is unreachable.'));
  assert.match(gone, /AC <b>unreachable<\/b>/);
  assert.ok(!/Heating <b>/.test(gone), 'no heating in this house');
  const dark = house({}, { ...REGISTRY, entities: REGISTRY.entities.filter((e) => e.domain !== 'light') }).draw();
  assert.ok(!dark.includes('data-arg="all-off"') && !dark.includes('lights on'));
});

test('a house with nothing in it: every screen is there, without empty cards', () => {
  const { draw } = house(Object.fromEntries(ENTITIES.map(([id]) => [id, undefined])), { floors: [], areas: [], entities: [], devices: 0 });
  for (const layout of LAYOUTS) {
    for (const view of ['home', 'energy', 'network']) assert.ok(draw({ layout, view, floor: undefined }).includes('id="main"'), `${layout} ${view}`);
    const home = draw({ layout, floor: undefined });
    assert.ok(!home.includes('slot-lights') && !home.includes('slot-tonight'), layout);
  }
});

test('energy: an answer without totals counts as not configured; sensors that are silent are not "none chosen"', () => {
  const map = defaultConfig(createFixture()).energy.map;
  for (const snap of [null, {}, [], { solar: [{ energy: 'sensor.e', power: null }] }, { grid: [{ import: [], export: [], power: null }], today: {} }]) {
    const { energy } = buildEnergy(snap, {}, map);
    assert.deepEqual([energy.today.solar, energy.today.consumed, energy.house, energy.silent], [null, null, null, false], JSON.stringify(snap));
  }
  const solar = { solar: [{ energy: 'sensor.e', power: 'sensor.p' }], today: {} };
  assert.equal(buildEnergy(solar, { 'sensor.p': GONE }, map).energy.silent, true);
  assert.equal(buildEnergy(null, { 'sensor.p': GONE }, { ...map, house: 'sensor.p' }).energy.silent, true, 'one picked in the settings');
  assert.equal(buildEnergy(null, {}, { ...map, solar: null, grid: null, house: null }).energy.silent, false);
  const { d, draw } = house();
  for (const [silent, text] of [[true, 'not reporting'], [false, 'pick the sensors in Settings']]) {
    d.energy = { ...buildEnergy(null, {}, map).energy, silent };
    assert.ok(draw({ view: 'energy' }).includes(text), text);
  }
});

test('a moment or an amount that is not known is a dash', () => {
  for (const lang of ['en', 'nl']) {
    const { f } = setup({ lang }).c;
    for (const odd of [undefined, null, NaN, 'text', {}, new Date('x')]) assert.equal(f.stamp(odd), '-', String(odd));
    for (const odd of [undefined, null, NaN, 'text', {}]) assert.equal(f.money(odd), '-', String(odd));
  }
});

test('a label that is no text counts as none', () => {
  for (const odd of [{}, [], null, undefined]) assert.equal(cleanLabel(odd), '');
  assert.deepEqual([cleanLabel(' My  room '), cleanLabel(5)], ['My room', '5']);
});
