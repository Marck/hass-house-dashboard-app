// A live house never shows the demo's invented one, and nothing on the screen only pretends to do something.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BACK_MS, signInPage, startWith, START_VIEWS, timeToGoBack } from '../../app/frontend/js/start.js';
import { buildLive, applyStates, removeStates, CONDITIONS } from '../../app/frontend/js/live.js';
import en from '../../app/frontend/js/i18n/en.js';
import nl from '../../app/frontend/js/i18n/nl.js';
import { appView } from '../../app/frontend/js/views/app.js';
import { LAYOUTS, render, setup } from './helpers.js';

const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');

// Safari shows this page from its cache after "back" and when it reopens a tab, also once nobody is signed in.
test('a page without a session goes to the sign-in page instead of waiting for one', () => {
  assert.equal(signInPage(null), '/welcome.html');
  assert.equal(signInPage({ signedIn: false }), '/welcome.html');
  assert.equal(signInPage({ signedIn: true }), null, 'signed in after all: it asks again');
  assert.equal(signInPage(undefined), null, 'no answer is not "nobody": a removed device must still hear it, and wipe itself');
  const signin = main.slice(main.indexOf("how === 'signin'"), main.indexOf("liveMessage('live.server')"));
  assert.match(signin, /checkMe\(\)\.then\(\(me\) => \{\s*const to = signInPage\(me\);\s*return to \? window\.location\.replace\(to\)/);
});

test('back to the start screen: ten minutes after the last touch, once, on a paired device unless it was told not to', () => {
  assert.equal(BACK_MS, 600_000);
  const device = { me: { kind: 'device' }, back: null };
  const at = (ms, s = device, more = {}) => timeToGoBack(s, { usedAt: 1000, now: 1000 + ms, ...more });
  assert.deepEqual([at(BACK_MS - 1), at(BACK_MS), at(BACK_MS * 9)], [false, true, true]);
  assert.equal(at(BACK_MS, device, { backAt: 1000 + BACK_MS }), false, 'it is there already: nothing until the next touch');
  assert.equal(at(BACK_MS, { ...device, back: false }), false);
  assert.equal(at(BACK_MS, { me: { kind: 'person' }, back: null }), false, 'somebody\'s own phone stays where it was');
  assert.equal(at(BACK_MS, { me: null, back: true }), true);
  assert.equal(at(BACK_MS, { ...device, onboard: { step: 0 } }), false, 'halfway the first-run setup');
  // Settings, This device: the screens there are, and the switch; a house without a network screen does not offer it.
  const html = render({ state: { settings: true, start: 'energy', back: null } });
  for (const view of START_VIEWS) assert.match(html, new RegExp(`aria-pressed="${view === 'energy'}" data-action="start-view" data-arg="${view}"`), view);
  assert.match(html, /aria-checked="false" aria-label="Go back after 10 minutes" data-action="start-back"/);
  assert.ok(!render({ state: { settings: true }, tweak: (cfg) => { cfg.net = { unifi: false, zigbee: false }; } }).includes('data-arg="network" data-fid="start-view'));
  assert.match(main, /s\.view = match \? match\[1\] : s\.start;/, 'no address yet: the start screen');
});

test('only a demo server, or no server at all, gives the demo', () => {
  assert.equal(startWith(200, { mode: 'live' }), 'live');
  assert.equal(startWith(200, { mode: 'demo' }), 'demo');
  assert.equal(startWith(404, null, true), 'demo'); // the files alone
  assert.equal(startWith(404, null, false), 'again'); // a proxy without its routes yet
  assert.equal(startWith(401, { error: 'sign in' }), 'signin');
  for (const [status, info] of [[500, null], [502, null], [503, null], [429, null], [403, null], [200, null], [200, {}], [200, { mode: 'other' }], [undefined, undefined]]) {
    assert.equal(startWith(status, info), 'again', `${status} ${JSON.stringify(info)}`);
  }
});

test('nothing is drawn before there is a house to draw', () => {
  assert.match(main, /^function render\([^)]*\) \{\n\s*if \(!booted\) return;/m);
  assert.equal(main.match(/\bbooted = true;/g).length, 1);
  assert.match(main, /^function boot\(\) \{\n\s*booted = true;/m);
});

const weatherOf = (states) => {
  const { d } = setup();
  buildLive(d, { floors: [], areas: [], entities: [] }, states);
  return d;
};
const sky = (s, temperature, temperature_unit = '°C') => ({ s, a: { temperature, temperature_unit } });

test('the weather comes from Home Assistant; what it does not know is left out, never the demo\'s', () => {
  assert.equal(weatherOf({}).weather, null);
  assert.deepEqual(weatherOf({ 'weather.x': sky('partlycloudy', 8.4) }).weather, { temp: 8, unit: '°C', conditionKey: 'weather.partlycloudy' });
  assert.deepEqual(weatherOf({ 'weather.x': sky('sunny', 71.6, '°F') }).weather, { temp: 72, unit: '°F', conditionKey: 'weather.sunny' });
  assert.deepEqual(weatherOf({ 'weather.x': sky('made-up', -0.4) }).weather.conditionKey, null);
  assert.deepEqual(weatherOf({ 'weather.x': { s: 'fog', a: {} } }).weather, { temp: null, unit: '°C', conditionKey: 'weather.fog' });
  assert.equal(weatherOf({ 'weather.x': sky('unavailable', 8) }).weather, null);
  // Several: the home's own first, then the first that works; a change or a loss moves on.
  const d = weatherOf({ 'weather.a': sky('rainy', 5), 'weather.forecast_home': sky('sunny', 6) });
  assert.equal(d.weather.conditionKey, 'weather.sunny');
  removeStates(d, ['weather.forecast_home']);
  assert.equal(d.weather.conditionKey, 'weather.rainy');
  applyStates(d, { 'weather.a': sky('snowy', -1) });
  assert.deepEqual(d.weather, { temp: -1, unit: '°C', conditionKey: 'weather.snowy' });
});

test('every condition of Home Assistant has words in both languages', () => {
  assert.equal(CONDITIONS.length, 15);
  CONDITIONS.forEach((k) => assert.ok(en[`weather.${k}`] && nl[`weather.${k}`], k));
});

test('a value on the energy drawing is a button only when its card is on the screen', () => {
  LAYOUTS.forEach((layout) => {
    const { c, cfg } = setup({ state: { layout, view: 'energy' } });
    const leads = () => {
      const html = appView(c);
      const to = [...html.matchAll(/<button[^>]*data-action="flow" data-arg="(\w+)"/g)].map((m) => m[1]);
      to.forEach((card) => assert.ok(html.includes(`id="card-${card}"`), `${layout} ${card}`));
      return to.sort();
    };
    assert.deepEqual(leads(), ['balance', 'battery', 'consumption'], layout);
    cfg.cards.energy = cfg.cards.energy.filter((id) => id !== 'balance');
    assert.deepEqual(leads(), ['battery', 'consumption'], layout);
  });
});

test('every control on every screen has something that handles it', () => {
  const drawn = new Set();
  const see = (html) => [...html.matchAll(/data-(?:action|hold|input)="([\w-]+)"/g)].forEach((m) => drawn.add(m[1]));
  LAYOUTS.forEach((layout) => [
    {}, { edit: true }, { planEdit: true }, { room: 'room_01' }, { room: 'room_01', roomCfg: true }, { settings: true }, { grouping: true },
    { view: 'energy' }, { view: 'energy', edit: true }, { view: 'network' }, { view: 'network', netTab: 'availability' }, { view: 'network', menu: 'net-filter' }, { locked: true },
  ].forEach((state) => see(render({ state: { layout, ...state } }))));
  assert.ok(drawn.size > 40, String(drawn.size));
  const missing = [...drawn].filter((a) => !new RegExp(`(^\\s*(async )?'?${a}'?\\s*(\\(|:)|[=(] ?'${a}'|\\['?${a}'?\\]|'${a}')`, 'm').test(main));
  assert.deepEqual(missing, []);
});

test('no text tells a person that something comes later or that nothing happened, outside the demo\'s own note', () => {
  const said = Object.entries(en).filter(([, v]) => typeof v === 'string' && /demo/i.test(v)).map(([k]) => k).sort();
  // Each of these is only reachable in the demo (the views' and main.js's own tests of d.live).
  assert.deepEqual(said, ['data.demo', 'music.artist', 'music.artist2', 'music.artist3', 'music.radio', 'music.track', 'music.track2', 'music.track3', 'onboard.demoNote', 'theme.sun.title', 'toast.evening', 'toast.mock']);
  assert.ok(!Object.values(en).some((v) => typeof v === 'string' && /available once|coming soon|not built/i.test(v)));
});
