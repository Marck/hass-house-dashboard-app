import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { defaultConfig, edit } from '../../app/frontend/js/config.js';
import { applyConfig, homeSummary, shownFloor } from '../../app/frontend/js/model.js';
import { defaultLock } from '../../app/frontend/js/lock.js';
import { defaultAccess } from '../../app/frontend/js/onboard.js';
import { context } from '../../app/frontend/js/views/app.js';
import { ageMotion, buildLive, applyStates, pickTarget, removeStates, kindOf, sunFrom, sunTimes, isOutside, personOf, roomIcon } from '../../app/frontend/js/live.js';
import { shortName } from '../../app/frontend/js/place.js';
import { LAYOUTS, render, viewAll } from './helpers.js';
import { resolveTheme } from '../../app/frontend/js/theme.js';

const EVIL = '<img src=x onerror=1>';

// A synthetic house as the backend serves it: registry and cleaned states.
const REGISTRY = {
  floors: [{ id: 'upstairs', name: 'Upstairs', level: 1 }, { id: 'ground', name: 'Ground', level: 0 }],
  areas: [
    { id: 'living', name: 'Living room', floor: 'ground' },
    { id: 'bed', name: `Bed ${EVIL}`, floor: 'upstairs' },
    { id: 'shed', name: 'Shed', floor: null },
  ],
  devices: 3,
  entities: [
    { id: 'light.one', domain: 'light', name: `Lamp ${EVIL}`, area: 'living', hidden: false },
    { id: 'light.two', domain: 'light', name: null, area: 'bed', hidden: false },
    { id: 'light.hidden', domain: 'light', name: 'Hidden', area: 'living', hidden: true },
    { id: 'switch.one', domain: 'switch', name: 'Socket', area: 'shed', hidden: false },
    { id: 'switch.setting', domain: 'switch', name: 'Auto update', area: 'shed', hidden: false, category: 'config' },
    { id: 'binary_sensor.door', domain: 'binary_sensor', name: 'Front door', area: 'living', hidden: false },
    { id: 'binary_sensor.move', domain: 'binary_sensor', name: 'Motion', area: 'bed', hidden: false },
    { id: 'sensor.temp', domain: 'sensor', name: 'Temperature', area: 'living', hidden: false },
    { id: 'sensor.power', domain: 'sensor', name: 'Power', area: 'living', hidden: false },
    { id: 'climate.heat', domain: 'climate', name: 'Radiator', area: 'living', hidden: false },
    { id: 'media_player.spk', domain: 'media_player', name: 'Speaker', area: 'living', hidden: false },
  ],
};
const NOW = 1_000_000;
const STATES = {
  'light.one': { s: 'on', a: {}, lc: NOW },
  'light.two': { s: 'unavailable', a: { friendly_name: 'Bedside' }, lc: NOW },
  'switch.one': { s: 'off', a: {}, lc: NOW },
  'binary_sensor.door': { s: 'on', a: { device_class: 'door' }, lc: NOW },
  'binary_sensor.move': { s: 'off', a: { device_class: 'motion' }, lc: NOW - 60 },
  'sensor.temp': { s: '20.5', a: { device_class: 'temperature' }, lc: NOW },
  'sensor.power': { s: '300', a: { device_class: 'power' }, lc: NOW },
  'climate.heat': { s: 'heat', a: { hvac_modes: ['off', 'heat'], current_temperature: 19, temperature: 21, min_temp: 7, max_temp: 30 }, lc: NOW },
  'media_player.spk': { s: 'playing', a: { media_title: `Song ${EVIL}`, volume_level: 0.25, supported_features: 16384 | 4 | 32 }, lc: NOW },
  'person.b': { s: 'not_home', a: { friendly_name: 'Bo' }, lc: NOW },
  'person.a': { s: 'home', a: { friendly_name: `Al ${EVIL}` }, lc: NOW },
  'person.c': { s: `Work ${EVIL}`, a: { friendly_name: 'Cy' }, lc: NOW },
  'person.d': { s: 'unavailable', a: {}, lc: NOW },
};

function live() {
  const d = createFixture();
  buildLive(d, REGISTRY, JSON.parse(JSON.stringify(STATES)));
  applyStates(d, { 'binary_sensor.move': STATES['binary_sensor.move'] }, NOW);
  const cfg = defaultConfig(d);
  applyConfig(d, cfg);
  return { d, cfg };
}

test('the dashboard knows lights, switches, climate, speakers, doors, motion and temperatures', () => {
  assert.equal(kindOf('light.x'), 'light');
  assert.equal(kindOf('media_player.x'), 'speaker');
  assert.equal(kindOf('binary_sensor.x', { device_class: 'window' }), 'door');
  assert.equal(kindOf('binary_sensor.x', { device_class: 'occupancy' }), 'motion');
  assert.equal(kindOf('binary_sensor.x', { device_class: 'smoke' }), null);
  assert.equal(kindOf('sensor.x', { device_class: 'temperature' }), 'temp');
  assert.equal(kindOf('sensor.x', { device_class: 'power' }), null);
});

test('floors by level, areas as rooms, areas without a floor on "Other", hidden entities left out', () => {
  const { d } = live();
  assert.deepEqual(d.floors.map((fl) => fl.id), ['ground', 'upstairs', 'floor_other']);
  assert.deepEqual(d.floors.map((fl) => fl.rooms), [['living'], ['bed'], ['shed']]);
  assert.ok(!d.ha.entities['light.hidden'] && !d.ha.entities['sensor.power'] && !d.ha.entities['switch.setting'], 'hidden, unknown and settings entities left out');
  assert.deepEqual(d.rooms.living.lights, ['light.one']);
  assert.equal(d.rooms.living.temp, 20.5);
  assert.equal(d.rooms.living.door.open, true);
  assert.equal(d.rooms.bed.motion, 'recent', 'motion a minute ago');
  assert.ok(d.people.every((p) => p.id.startsWith('person.')), 'no made-up people in a real house');
  assert.ok(!Object.keys(d.lights).some((id) => id.startsWith('light_')), 'no demo lights left');
});

test('states: unavailable stays unavailable, climate and speakers are read from attributes', () => {
  const { d } = live();
  assert.equal(d.lights['light.two'].reachable, false);
  assert.equal(homeSummary(d).unreachable, 1);
  assert.deepEqual([d.climate['climate.heat'].kind, d.climate['climate.heat'].on, d.climate['climate.heat'].target], ['heating', true, 21]);
  assert.deepEqual(d.speakers['media_player.spk'].features, ['play', 'next', 'volume']);
  assert.equal(d.speakers['media_player.spk'].volume, 25);
  applyStates(d, { 'light.one': { s: 'off', a: {}, lc: NOW + 1 } });
  assert.equal(d.lights['light.one'].on, false);
  removeStates(d, ['light.one']);
  assert.equal(d.lights['light.one'].reachable, false, 'a removed entity shows as unavailable');
});

test('names from Home Assistant are shown as text, escaped, in every layout and language', () => {
  const { d, cfg } = live();
  for (const lang of ['en', 'nl']) {
    for (const layout of LAYOUTS) {
      for (const state of [{}, { room: 'living' }, { room: 'bed' }, { room: 'living', roomCfg: true }, { settings: true }, { view: 'energy' }, { view: 'network' }]) {
        const s = {
          theme: { mode: 'auto', manual: 'light' }, sun: 'above', layout, netWidth: 1000, view: 'home', room: null, roomCfg: false,
          settings: false, floor: 'ground', netTab: 'network', netView: 'all', site: 'site_01', device: null, evPeriod: 'day', menu: null,
          edit: false, planEdit: false, confirm: null, locked: false, pinPad: false, pinEntry: '', diag: null,
          grouping: false, musicSel: null, musicPick: [], timers: [], onboard: null, lang, lock: defaultLock(), access: defaultAccess(), ...state,
        };
        const html = viewAll(context(s, d, createI18n(lang), cfg));
        assert.ok(!html.includes('<img'), `unescaped name: ${lang} ${layout} ${JSON.stringify(state)}`);
        assert.ok(!html.includes('[object Object]'), `a name object leaked: ${lang} ${layout} ${JSON.stringify(state)}`);
        assert.ok(!/NaN|undefined/.test(html.replace(/<[^>]+>/g, ' ')), `a missing value shown: ${lang} ${layout} ${JSON.stringify(state)}`);
        assert.ok(!/\[[a-z]+\.[a-zA-Z.]+\]/.test(html), `missing translation: ${lang} ${layout} ${JSON.stringify(state)}`);
      }
    }
  }
  const home = viewAll(context({ ...JSON.parse('{}'), theme: { mode: 'auto', manual: 'light' }, sun: 'above', layout: 'desktop', view: 'home', floor: 'ground', netTab: 'network', netView: 'all', site: 'site_01', evPeriod: 'day', musicPick: [], timers: [], lang: 'en', lock: defaultLock(), access: defaultAccess() }, d, createI18n('en'), cfg));
  assert.ok(home.includes('Living room') && !home.includes('demo data'), 'nothing made up is left on the home screen');
});

test('the evening card and the watering card never show made-up data in a real house', () => {
  const { d, cfg } = live();
  const home = () => viewAll(context({ theme: { mode: 'dark', manual: 'dark' }, sun: 'below', layout: 'desktop', view: 'home', floor: 'ground', netTab: 'network', netView: 'all', timers: [], lang: 'en', locked: false, edit: false, planEdit: false, menu: null, onboard: null, settings: false, room: null, lock: defaultLock(), access: defaultAccess() }, d, createI18n('en'), cfg));
  assert.ok(!/data-action="zone"|slot-irrigation/.test(home()), 'no watering without a device');
  assert.ok(!home().includes('Sun sets') && !home().includes('string-lights'), 'no sunset before Home Assistant gave one');
  assert.ok(!/data-arg="(outside-on|evening)"/.test(home()), 'no button for lights outside when there are none');
  d.tonight = { ...d.tonight, ...sunTimes({ s: 'above_horizon', a: { next_rising: '2026-06-02T03:20:00Z', next_setting: '2026-06-01T19:50:00Z' } }) };
  d.rooms.living.outdoor = true;
  assert.ok(home().includes('Sun sets') && home().includes('data-arg="evening"'));
  assert.ok(!/NaN|undefined/.test(home()));
});

test('the picked temperature stays while a slow device still reports the old one, and the newest pick wins', () => {
  const d = createFixture();
  buildLive(d, REGISTRY, JSON.parse(JSON.stringify(STATES)));
  const tells = (temperature, s = 'heat') => { applyStates(d, { 'climate.heat': { s, a: { hvac_modes: ['off', 'heat'], temperature, min_temp: 7, max_temp: 30 }, lc: NOW } }); return d.climate['climate.heat'].target; };
  const first = pickTarget(d, 'climate.heat', 19.5);
  assert.equal(tells(21), 19.5);
  const second = pickTarget(d, 'climate.heat', 18);
  first();
  assert.equal(tells(21), 18, 'the answer to the first does not end the second');
  second();
  assert.equal(tells(21), 21, 'then what the device says');
  second();
});

test('a freezer or fridge is not the temperature of the room it stands in', () => {
  const temp = (sensors) => {
    const d = createFixture();
    const extra = sensors.map(([name], i) => ({ id: `sensor.t${i}`, domain: 'sensor', name, area: 'shed', hidden: false }));
    const states = Object.fromEntries(sensors.map(([, s], i) => [`sensor.t${i}`, { s, a: { device_class: 'temperature' }, lc: NOW }]));
    buildLive(d, { ...REGISTRY, entities: REGISTRY.entities.concat(extra) }, { ...JSON.parse(JSON.stringify(STATES)), ...states });
    applyConfig(d, defaultConfig(d));
    return d.rooms.shed.temp;
  };
  assert.equal(temp([['Freezer probe temperature', '-18.0'], ['Freezer sensor temperature', '16.7']]), 16.7, 'the same device measures the room outside the freezer');
  assert.equal(temp([['Koelkast', '4.2']]), undefined, 'nothing rather than the inside of a fridge');
  assert.equal(temp([['Shed temperature', '-3']]), -3, 'a cold shed is really cold');
});

test('a room is outside by its own name or its floor, in both languages', () => {
  for (const names of [['Garden'], ['Shed', 'Outside'], ['Achtertuin'], ['Terras'], ['Oprit']]) assert.ok(isOutside(...names), names.join());
  for (const names of [['Kitchen', 'Ground'], ['Hallway', undefined], [null]]) assert.ok(!isOutside(...names), String(names));
});

test('every mode Home Assistant has for a climate device draws its room, with only the modes and fan speeds it has', () => {
  for (const mode of ['off', 'heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only', 'unavailable', 'something_new']) {
    const { d, cfg } = live();
    applyStates(d, { 'climate.heat': { s: mode, a: { hvac_modes: ['off', 'cool', 'fan_only', 'heat_cool'], fan_modes: ['auto', `Level ${EVIL}`], fan_mode: 'auto', current_temperature: 19, temperature: 21, min_temp: 7, max_temp: 30 }, lc: NOW } });
    const html = viewAll(context({ theme: { mode: 'dark', manual: 'dark' }, sun: 'below', layout: 'desktop', view: 'home', floor: 'ground', netTab: 'network', netView: 'all', timers: [], lang: 'en', locked: false, edit: false, planEdit: false, menu: null, onboard: null, settings: false, room: 'living', lock: defaultLock(), access: defaultAccess() }, d, createI18n('en'), cfg));
    assert.ok(!html.includes('<img') && !/undefined|\[ac\./.test(html), mode);
    const offered = [...html.matchAll(/data-action="ac-mode" data-arg="climate.heat" data-val="([a-z_]+)"/g)].map((m) => m[1]);
    assert.deepEqual(offered, ['cool', 'fan', 'heat_cool'], mode);
    assert.equal((html.match(/data-action="ac-fan"/g) || []).length, 2, mode);
    assert.ok(!html.includes('data-action="ac-preset"'), 'no presets it does not have');
  }
});

test('Automatic theme follows the sun entity; anything else keeps the light theme', () => {
  assert.equal(sunFrom({ s: 'below_horizon' }), 'below');
  assert.equal(sunFrom({ s: 'above_horizon' }), 'above');
  for (const st of [undefined, null, { s: 'unavailable' }, { s: 'unknown' }, {}]) assert.equal(sunFrom(st), 'unavailable');
  const auto = { mode: 'auto', manual: 'light' };
  assert.equal(resolveTheme(auto, sunFrom({ s: 'below_horizon' })), 'dark');
  assert.equal(resolveTheme(auto, sunFrom(undefined)), 'light');
  assert.equal(resolveTheme({ mode: 'manual', manual: 'light' }, sunFrom({ s: 'below_horizon' })), 'light');
});

test('live: the theme menu shows the sun from Home Assistant and offers no demo switch', () => {
  const html = render({ state: { menu: 'theme', sunLive: true, sun: 'below' } });
  assert.match(html, /Sun state from Home Assistant: Sun down/);
  assert.doesNotMatch(html, /data-action="sun"/);
  assert.match(render({ state: { menu: 'theme' } }), /data-action="sun"/);
});

// Every way Home Assistant says "no value": its two states, values a broken
// integration can send, and attributes that are missing, null or of the wrong type.
const ODD = ['unavailable', 'unknown', '', ' ', 'None', 'none', 'null', 'nan', 'NaN', 'inf', '-inf', 'Infinity', '1e999', 'abc', '0x10'];
const ODD_ATTRS = [{}, null, { current_temperature: null, temperature: null }, { current_temperature: 'x', temperature: '21', hvac_modes: 'heat', min_temp: null },
  { hvac_action: 'defrosting' }, { hvac_action: 'preheating' }, { hvac_action: 'drying' }, { hvac_action: 'fan' }, { hvac_action: 'off' }, { hvac_action: 'something_new' },
  { target_temp_low: null, target_temp_high: 24 }, { volume_level: 'loud', supported_features: 'x', media_title: null }, { device_class: 'door' }];

test('no state or attribute Home Assistant can send breaks a screen or shows as 0, NaN or Infinity', () => {
  const s0 = { theme: { mode: 'auto', manual: 'light' }, sun: 'above', netWidth: 1000, view: 'home', room: null, roomCfg: false, settings: false, floor: 'ground',
    netTab: 'network', netView: 'all', site: 'site_01', device: null, evPeriod: 'day', menu: null, edit: false, planEdit: false, confirm: null, locked: false,
    pinPad: false, pinEntry: '', diag: null, grouping: false, musicSel: null, musicPick: [], timers: [], onboard: null, lock: defaultLock(), access: defaultAccess() };
  const ids = Object.keys(STATES);
  for (const value of ODD) {
    for (const attrs of ODD_ATTRS) {
      const states = Object.fromEntries(ids.map((id) => [id, { s: value, a: attrs, lc: NOW }]));
      const d = createFixture();
      buildLive(d, REGISTRY, states);
      applyStates(d, states, NOW);
      const cfg = defaultConfig(d);
      applyConfig(d, cfg);
      assert.equal(d.rooms.living.temp, undefined, `a temperature of "${value}" is no temperature`);
      for (const view of ['home', 'energy']) {
        for (const [i, extra] of [{}, { room: 'living' }, { room: 'bed' }].entries()) {
          const layout = LAYOUTS[(i + ODD.indexOf(value)) % LAYOUTS.length];
          const lang = (ODD.indexOf(value) + i) % 2 ? 'nl' : 'en';
          const html = viewAll(context({ ...s0, view, layout, lang, ...extra }, d, createI18n(lang), cfg)).replace(/<[^>]+>/g, ' ');
          const bad = html.match(/.{0,60}(NaN|undefined|Infinity|\bnull\b).{0,20}/);
          assert.ok(!bad, `"${value}" ${JSON.stringify(attrs)} ${view} ${JSON.stringify(extra)}: ${bad && bad[0].replace(/\s+/g, ' ')}`);
        }
      }
    }
  }
});

test('the states of a whole house going unavailable (a restart) and coming back', () => {
  const { d } = live();
  const down = Object.fromEntries(Object.keys(STATES).map((id) => [id, { s: 'unavailable', a: { restored: true }, lc: NOW }]));
  applyStates(d, down, NOW);
  assert.equal(d.lights['light.one'].reachable, false);
  assert.equal(d.lights['light.one'].on, false);
  applyStates(d, JSON.parse(JSON.stringify(STATES)), NOW);
  assert.equal(d.lights['light.one'].on, true);
});

test('people show their zone only: home, away, another zone or unknown, no battery', () => {
  const { d, cfg } = live();
  assert.deepEqual(d.people.map((p) => [p.id, p.state, p.zoneKey && p.zoneKey.text]), [
    ['person.a', 'home', undefined], ['person.b', 'away', undefined], ['person.c', 'zone', `Work ${EVIL}`], ['person.d', 'unknown', undefined],
  ]);
  assert.ok(d.people.every((p) => p.battery === undefined));
  const html = viewAll(context({ theme: { mode: 'auto', manual: 'light' }, sun: 'above', layout: 'desktop', view: 'home', floor: 'ground', netTab: 'network', netView: 'all', site: 'site_01', evPeriod: 'day', musicPick: [], timers: [], lang: 'nl', lock: defaultLock(), access: defaultAccess() }, d, createI18n('nl'), cfg));
  const people = html.slice(html.indexOf('<ul class="people"'), html.indexOf('</ul>', html.indexOf('<ul class="people"')));
  for (const word of ['thuis', 'onderweg', 'Work', 'onbekend', 'is-home', 'is-away', 'is-zone', 'is-unknown']) assert.ok(people.includes(word), word);
  assert.ok(!people.includes('person-batt') && !people.includes('<img'));
  applyStates(d, { 'person.b': { s: 'Shop', a: { friendly_name: 'Bo' } } });
  assert.equal(d.people.find((p) => p.id === 'person.b').zoneKey.text, 'Shop');
  removeStates(d, ['person.a']);
  assert.deepEqual(['state', 'nameKey'].map((k) => d.people.find((p) => p.id === 'person.a')[k]), ['unknown', { text: `Al ${EVIL}` }], 'a removed person shows as unknown, under their name');
  assert.equal(personOf('person.x', null).nameKey.text, 'x');
});

test('live: no car and no watering card, no settings for them and no offer of one: nothing is read from Home Assistant for them yet', () => {
  const { d, cfg } = live();
  cfg.cards.energy = [...new Set([...cfg.cards.energy, 'ev'])];
  cfg.ev.map.power = 'sensor-02'; // a choice from the demo
  const state = { theme: { mode: 'auto', manual: 'light' }, sun: 'above', layout: 'desktop', floor: 'ground', netTab: 'network', netView: 'all', timers: [], site: 'site_1', lock: { enabled: false }, access: defaultAccess(), night: {} };
  const draw = (more) => viewAll(context({ ...state, ...more }, d, createI18n('en'), cfg));
  for (const edit of [false, true]) {
    assert.ok(!draw({ view: 'energy', edit }).includes('id="card-ev"'));
    assert.ok(!/slot-irrigation/.test(draw({ view: 'home', edit })));
  }
  cfg.cards.energy = cfg.cards.energy.filter((id) => id !== 'ev');
  assert.ok(!draw({ view: 'energy', edit: true }).includes('data-arg="ev"'), 'not offered as a hidden card');
  assert.ok(!draw({ view: 'home', settings: true, settingsTab: 'household' }).includes('id="set-ev"'));
});

test('occupancy that holds on after the movement is not "motion now" while a motion sensor says it stopped (owner, 2026-12-17)', () => {
  // One device, two entities: motion for about a minute per detection, occupancy for 10 minutes after the last one.
  const registry = JSON.parse(JSON.stringify(REGISTRY));
  registry.entities.push({ id: 'binary_sensor.held', domain: 'binary_sensor', name: 'Occupancy', area: 'bed', hidden: false });
  const states = JSON.parse(JSON.stringify(STATES));
  states['binary_sensor.held'] = { s: 'on', a: { device_class: 'occupancy' }, lc: NOW - 180 };
  states['binary_sensor.move'] = { s: 'off', a: { device_class: 'motion' }, lc: NOW - 120 };
  for (const order of [registry.entities, [...registry.entities].reverse()]) {
    const d = createFixture();
    buildLive(d, { ...registry, entities: order }, JSON.parse(JSON.stringify(states)));
    applyStates(d, { 'binary_sensor.move': states['binary_sensor.move'] }, NOW);
    applyConfig(d, defaultConfig(d));
    assert.equal(d.rooms.bed.motion, 'recent', 'the motion sensor decides, whichever entity comes first');
    assert.deepEqual(homeSummary(d).motionNow, []);
    applyStates(d, { 'binary_sensor.move': { s: 'on', lc: NOW } }, NOW);
    applyConfig(d, defaultConfig(d));
    assert.equal(d.rooms.bed.motion, 'now');
  }
  // A room with only an occupancy or presence sensor still shows it.
  const only = JSON.parse(JSON.stringify(REGISTRY));
  only.entities = only.entities.filter((e) => e.id !== 'binary_sensor.move');
  only.entities.push({ id: 'binary_sensor.held', domain: 'binary_sensor', name: 'Presence', area: 'bed', hidden: false });
  const d = createFixture();
  buildLive(d, only, { ...JSON.parse(JSON.stringify(STATES)), 'binary_sensor.held': { s: 'on', a: { device_class: 'presence' }, lc: NOW } });
  applyConfig(d, defaultConfig(d));
  assert.equal(d.rooms.bed.motion, 'now');
});

test('"motion recently" ends 10 minutes after the movement stopped, also without another event', () => {
  const { d } = live(); // the bedroom's motion stopped a minute before NOW
  ageMotion(d, NOW + 8 * 60);
  applyConfig(d, defaultConfig(d));
  assert.equal(d.rooms.bed.motion, 'recent');
  ageMotion(d, NOW + 9 * 60);
  applyConfig(d, defaultConfig(d));
  assert.equal(d.rooms.bed.motion, null);
});

test('a live house without door sensors shows no doors: no chip, no door phrase, no legend entry, no door icons', () => {
  const registry = JSON.parse(JSON.stringify(REGISTRY));
  registry.entities = registry.entities.filter((e) => e.id !== 'binary_sensor.door');
  const base = { theme: { mode: 'auto', manual: 'light' }, sun: 'above', view: 'home', floor: 'ground', netTab: 'network', netView: 'all', site: 'site_01', evPeriod: 'day', musicPick: [], timers: [], lock: defaultLock(), access: defaultAccess() };
  for (const [reg, doors] of [[registry, false], [REGISTRY, true]]) {
    const d = createFixture();
    buildLive(d, reg, JSON.parse(JSON.stringify(STATES)));
    const cfg = defaultConfig(d);
    applyConfig(d, cfg);
    assert.ok(Object.values(d.rooms).every((r) => r.icon !== 'door'), 'a room icon never looks like a door sensor');
    for (const lang of ['en', 'nl']) {
      for (const layout of LAYOUTS) {
        const i18n = createI18n(lang);
        const html = viewAll(context({ ...base, layout, lang }, d, i18n, cfg));
        const text = html.replace(/<[^>]+>/g, ' ');
        for (const key of ['home.doors.none', 'home.doorsClosed']) assert.equal(text.includes(i18n.tx(key)), false, `${key} ${lang} ${layout}`);
        if (!doors) {
          assert.equal(html.includes('door-glyph'), false);
          assert.equal(html.includes('is-door'), false, `no door chip or swatch ${lang} ${layout}`);
          assert.equal(text.includes(i18n.tx('legend.door')), false);
        } else {
          assert.ok(html.includes(i18n.tx('home.doorOpen', { room: 'Living room' })), 'with a sensor the open door still shows');
        }
      }
    }
  }
});

test('room icons come from the area name, a house when nothing matches', () => {
  const cases = { 'Master bedroom': 'bed', Slaapkamer: 'bed', Badkamer: 'bath', Kitchen: 'utensils', Woonkamer: 'sofa', Hallway: 'stairs', Overloop: 'stairs',
    Kantoor: 'laptop', Tuin: 'tree', Garage: 'car', Bijkeuken: 'washer', Terras: 'sun', Central: 'home', Attic: 'home', '': 'home' };
  for (const [name, ic] of Object.entries(cases)) assert.equal(roomIcon(name), ic, name);
});

test('a room groups a device\'s entities under the device name, every layout and language (owner, 2026-12-17)', () => {
  const registry = JSON.parse(JSON.stringify(REGISTRY));
  registry.deviceNames = { clock: 'Desk clock', bulb: 'Ceiling' };
  const add = (id, device) => registry.entities.push({ id, domain: id.split('.')[0], name: null, area: 'living', hidden: false, device });
  ['light.ind_1', 'light.ind_2', 'light.matrix', 'switch.transition'].forEach((id) => add(id, 'clock'));
  add('light.ceiling', 'bulb');
  const states = JSON.parse(JSON.stringify(STATES));
  const st = (name) => ({ s: 'off', a: { friendly_name: name }, lc: NOW });
  Object.assign(states, { 'light.ind_1': st('Desk clock Indicator 1'), 'light.ind_2': st('Desk clock - Indicator 2'), 'light.matrix': st('Matrix'),
    'switch.transition': st('Desk clock Transition'), 'light.ceiling': st('Ceiling') });
  const d = createFixture();
  buildLive(d, registry, states);
  const cfg = defaultConfig(d);
  applyConfig(d, cfg);
  const base = { theme: { mode: 'auto', manual: 'light' }, sun: 'above', view: 'home', room: 'living', floor: 'ground', netTab: 'network', netView: 'all', site: 'site_01', evPeriod: 'day', musicPick: [], timers: [], lock: defaultLock(), access: defaultAccess() };
  for (const lang of ['en', 'nl']) {
    for (const layout of LAYOUTS) {
      const html = viewAll(context({ ...base, layout, lang }, d, createI18n(lang), cfg));
      const lights = html.slice(html.indexOf('light-grid'), html.indexOf('</ul>', html.indexOf('light-grid')));
      assert.equal((lights.match(/class="tile-group"/g) || []).length, 1, `one heading among the lights ${lang} ${layout}`);
      assert.ok(lights.indexOf('<b>Lamp one</b>') < lights.indexOf('Desk clock</h4>'), 'entities without a group first');
      for (const name of ['Indicator 1', 'Indicator 2', 'Matrix']) assert.ok(lights.includes(`<b>${name}</b>`), `${name} under its device`);
      assert.ok(lights.includes('<b>Ceiling</b>') && !lights.includes('Ceiling</h4>'), 'a device with one entity here gets no heading');
      assert.ok(html.includes('<b>Desk clock Transition</b>'), 'alone in its section, a switch keeps its full name');
      assert.ok(html.includes('data-arg="light.ind_1"'), 'still the same control');
    }
  }
  assert.equal(shortName('Desk clock - Indicator 2', 'Desk clock'), 'Indicator 2');
  assert.equal(shortName('Matrix', 'Desk clock'), null);
  assert.equal(shortName('Desk clock', 'Desk clock'), null, 'the device\'s main entity keeps the device name');
  assert.equal(shortName('Desk clocks', 'Desk clock'), null, 'only the whole device name');
});

test('the home screen starts on the ground floor, whatever the ids and the order of the floors', () => {
  const house = (floors, areas, change) => {
    const d = createFixture();
    buildLive(d, { floors, areas: areas.map(([id, floor]) => ({ id, name: id, floor })), entities: [] }, {});
    const cfg = defaultConfig(d);
    if (change) change(cfg, d);
    applyConfig(d, cfg);
    return d;
  };
  const LEVELS = [{ id: 'cellar', name: 'Cellar', level: -1 }, { id: 'ground', name: 'Ground', level: 0 }, { id: 'up', name: 'Up', level: 1 }];
  const ROOMS = [['storage', 'cellar'], ['living', 'ground'], ['bedroom', 'up'], ['garden', 'ground']];
  assert.equal(shownFloor(house(LEVELS, ROOMS)).id, 'ground', 'not the cellar');

  // The first floor made by hand gets the id the demo's ground floor has.
  const added = house(LEVELS, ROOMS, (cfg) => {
    assert.equal(edit.addFloor(cfg, 'Outside'), 'floor_01');
    edit.setRoomFloor(cfg, 'garden', 'floor_01');
  });
  assert.equal(shownFloor(added).id, 'ground');
  assert.equal(shownFloor(added, 'floor_01').id, 'floor_01', 'chosen by hand');
  assert.equal(shownFloor(added, 'gone').id, 'ground', 'a floor that is gone');

  const outsideFirst = [{ id: 'out', name: 'Outside', level: 0 }, { id: 'ground', name: 'Ground', level: 1 }];
  assert.equal(shownFloor(house(outsideFirst, [['garden', 'out'], ['living', 'ground']])).id, 'ground', 'not a floor with only rooms outside');
  assert.equal(shownFloor(house(LEVELS, ROOMS, (cfg) => { edit.moveFloor(cfg, 'up', 'up'); edit.moveFloor(cfg, 'up', 'up'); })).id, 'ground', 'the order changes nothing when the levels are known');

  const plain = [{ id: 'a', name: 'A', level: null }, { id: 'b', name: 'B', level: null }];
  assert.equal(shownFloor(house(plain, [['garden', 'a'], ['living', 'b']])).id, 'b', 'without levels: the first one with a room indoors');
  assert.equal(shownFloor(house(plain, [['garden', 'a']])).id, 'a', 'only outside');
  const demo = createFixture();
  applyConfig(demo, defaultConfig(demo));
  assert.equal(shownFloor(demo).id, 'floor_01', 'the demo');
});

test('a Home Assistant without a single area still gives a home screen', () => {
  const html = LAYOUTS.map((layout) => render({ state: { layout, planEdit: true, floor: null }, tweak: (cfg, d) => {
    buildLive(d, { floors: [], areas: [], entities: [] }, {});
    Object.assign(cfg, defaultConfig(d));
  } }));
  html.forEach((page) => assert.ok(page.includes('data-action="floor-add"') && page.includes('data-action="room-add"'), 'with a floor to add a room to'));
});
