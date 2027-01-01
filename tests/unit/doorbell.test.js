// The doorbell, the on/off helpers and the favourites: what is found, what is chosen, and what the screens say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isMediaAddress as backendAddress } from '../../app/backend/commands.js';
import { toCommand } from '../../app/frontend/js/command.js';
import { edit, FAVS_MAX, isMediaAddress, normalizeConfig, serializeConfig } from '../../app/frontend/js/config.js';
import { bellBeside, bellCamera, bellChoices, bellOf, rangAt } from '../../app/frontend/js/doorbell.js';
import { helperChoices, helpersNow } from '../../app/frontend/js/helpers.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { context } from '../../app/frontend/js/views/app.js';
import { bellSettings, ringScreen } from '../../app/frontend/js/views/ring.js';
import { render, setup } from './helpers.js';
import { defaultLock, isBlocked } from '../../app/frontend/js/lock.js';

const NOW = Date.UTC(2027, 0, 4, 12, 0, 0);
const at = (ms) => new Date(NOW + ms).toISOString();
const ring = (s, more = {}) => ({ s, a: { device_class: 'doorbell', event_type: 'ring', ...more } });
const HOSTILE = '<img src=x onerror=1>';
const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');

test('the doorbell: the one Home Assistant calls so, unless the household chose another or none', () => {
  const states = { 'event.button': { s: at(0), a: {} }, 'event.front': ring(at(0)), 'binary_sensor.visitor': { s: 'off', a: {} } };
  assert.equal(bellOf(states, {}), 'event.front');
  assert.equal(bellOf(states, { doorbell: { bell: 'binary_sensor.visitor' } }), 'binary_sensor.visitor');
  assert.equal(bellOf(states, { doorbell: { bell: null } }), null);
  assert.equal(bellOf({ 'event.button': states['event.button'] }, {}), null, 'a button is no doorbell');
});

test('another choice than the doorbell Home Assistant names: the settings say so, because then nothing may ring', () => {
  const states = { 'event.front': ring(at(0)), 'event.old_message': { s: 'unknown', a: {} } };
  assert.equal(bellBeside(states, { doorbell: { bell: 'event.old_message' } }), 'event.front');
  for (const doorbell of [undefined, {}, { bell: null }, { bell: 'event.front' }]) assert.equal(bellBeside(states, { doorbell }), null);
  assert.equal(bellBeside({ 'event.old_message': states['event.old_message'] }, { doorbell: { bell: 'event.old_message' } }), null, 'there is no other');
  const { d, cfg, s } = setup({ lang: 'en' });
  Object.assign(d, { bellStates: states, bellChoices: [{ id: 'event.front', name: HOSTILE }, { id: 'event.old_message', name: 'Message' }] });
  const shown = (doorbell) => bellSettings(context(s, d, createI18n('en'), { ...cfg, doorbell }));
  assert.match(shown({ bell: 'event.old_message' }), /is-warn">Home Assistant calls .* the doorbell/);
  assert.ok(!shown({ bell: 'event.old_message' }).includes(HOSTILE));
  assert.doesNotMatch(shown({}), /is-warn">Home Assistant calls/);
});

test('a ring: a new moment that is now; not a restart, an old one, the same one again or another kind of event', () => {
  assert.equal(rangAt(ring(at(-3_600_000)), ring(at(-1000)), NOW), NOW - 1000);
  assert.equal(rangAt({ s: 'unknown', a: {} }, ring(at(-1000)), NOW), NOW - 1000, 'the first one ever');
  for (const [before, after, why] of [
    [ring(at(-1000)), ring(at(-1000)), 'the same'], [{ s: 'unavailable', a: {} }, ring(at(-3_600_000)), 'restored after a restart'],
    [undefined, ring(at(-600_000)), 'an old one'], [ring(at(-9e6)), ring(at(-1000), { event_type: 'motion' }), 'movement'],
    [ring(at(0)), { s: 'unavailable', a: {} }, 'gone'], [ring(at(0)), { s: 'unknown', a: {} }, 'unknown'], [ring(at(0)), undefined, 'removed'],
  ]) assert.equal(rangAt(before, after, NOW), null, why);
  assert.equal(rangAt({ s: 'unknown', a: {} }, { s: at(-500), a: { event_type: 'triggered' } }, NOW), NOW - 500, 'a chosen event without a class');
  assert.equal(rangAt({ s: 'off' }, { s: 'on', a: {} }, NOW), NOW, 'a sensor goes on');
  for (const [before, after] of [[{ s: 'on' }, { s: 'off' }], [undefined, { s: 'on' }], [{ s: 'unavailable' }, { s: 'on' }]]) assert.equal(rangAt(before, after, NOW), null);
});

test('its camera: the one of the same device, or the chosen one; never one this screen may not see', () => {
  const d = { cameras: { 'camera.front': {}, 'camera.garden': {} }, ha: { bells: { 'event.front': 'dev1' }, entities: { 'camera.front': { device: 'dev1' }, 'camera.garden': { device: 'dev2' } } } };
  assert.equal(bellCamera(d, {}, 'event.front'), 'camera.front');
  assert.equal(bellCamera(d, { doorbell: { camera: 'camera.garden' } }, 'event.front'), 'camera.garden');
  assert.equal(bellCamera(d, { doorbell: { camera: null } }, 'event.front'), null);
  assert.equal(bellCamera({ ...d, cameras: {} }, { doorbell: { camera: 'camera.garden' } }, 'event.front'), null);
  assert.equal(bellCamera({}, {}, null), null);
});

test('choosing in the settings: the likely ones first, the camera of the device comes along, and back to automatic', () => {
  const choices = bellChoices({ 'binary_sensor.doorbell_visitor': { a: { friendly_name: 'Visitor' } }, 'binary_sensor.window': { a: {} } }, [
    { id: 'event.button', name: 'Button' }, { id: 'event.front_doorbell', name: 'Front', camera: 'camera.front' }, { id: 'input_boolean.x', name: 'X' }, null]);
  assert.deepEqual(choices.map((x) => x.id), ['event.front_doorbell', 'binary_sensor.doorbell_visitor', 'event.button']);
  const { cfg, d } = setup();
  assert.ok(edit.setBell(cfg, 'event.front_doorbell', choices) && !edit.setBell(cfg, 'event.unknown', choices));
  assert.deepEqual(cfg.doorbell, { bell: 'event.front_doorbell', camera: 'camera.front' });
  assert.deepEqual(normalizeConfig(JSON.parse(serializeConfig(cfg)), d).doorbell, cfg.doorbell);
  assert.ok(edit.setBellCamera(cfg, '') && cfg.doorbell.camera === null && !edit.setBellCamera(cfg, 'light.x'));
  assert.ok(edit.setBell(cfg, 'auto', choices) && !('doorbell' in cfg));
  assert.equal(normalizeConfig({ ...cfg, doorbell: { bell: 'light.x', camera: 'https://evil' } }, d).doorbell, undefined);
});

test('the screen when somebody rings: the time and the picture, names shown as text, and a way to close it', () => {
  for (const lang of ['en', 'nl']) {
    const { d, cfg, s } = setup({ lang });
    d.cameras = { 'camera.front': { nameKey: { text: HOSTILE }, state: 'idle' } };
    const c = context({ ...s, camTick: 3 }, d, createI18n(lang), cfg);
    const html = ringScreen(c, { at: NOW, camera: 'camera.front' });
    assert.match(html, /src="\/api\/ha\/camera\/camera\.front\?w=1280&amp;t=3"/);
    assert.ok(html.includes('data-action="ring-close"') && !html.includes(HOSTILE) && !/undefined|NaN/.test(html));
    assert.ok(!ringScreen(c, { at: NOW, camera: null }).includes('<img'));
    const settings = bellSettings(c);
    assert.match(settings, /data-input="bell"/);
    assert.ok(!settings.includes(HOSTILE));
  }
  assert.match(main, /if \(resting\) wake\(\);\n {2}usedAt = Date\.now\(\);/, 'it wakes the night screen');
});

test('on/off helpers: only the chosen ones, by name, with a command each; one that does not answer cannot be switched', () => {
  const states = { 'input_boolean.guests': { s: 'on', a: { friendly_name: 'Guests' } }, 'input_boolean.away': { s: 'unavailable', a: {} }, 'input_boolean.other': { s: 'on', a: {} } };
  const list = helpersNow(states, { 'input_boolean.guests': { commands: true }, 'input_boolean.away': { commands: true }, 'input_boolean.other': {}, 'switch.x': { commands: true } });
  assert.deepEqual(list.map((x) => [x.id, x.on, x.reachable]), [['input_boolean.guests', true, true], ['input_boolean.away', false, false]]);
  assert.deepEqual(toCommand('helper', 'input_boolean.guests', '', { helpers: list }), { command: 'input_boolean.turn_off', entity: 'input_boolean.guests' });
  assert.equal(toCommand('helper', 'input_boolean.away', '', { helpers: list }), null);
  assert.equal(toCommand('helper', 'input_boolean.other', '', { helpers: list }), null);
  assert.deepEqual(helperChoices([{ id: 'input_boolean.b', name: 'B' }, { id: 'input_select.x', name: 'X' }, { id: 'input_boolean.a', name: 'A' }]).map((x) => x.id), ['input_boolean.a', 'input_boolean.b']);
  const html = render({ tweak: (cfg, d) => { d.helpers = [{ id: 'input_boolean.guests', name: HOSTILE, on: true, reachable: true }]; } });
  assert.match(html, /data-action="helper" data-arg="input_boolean\.guests"/);
  assert.ok(!html.includes(HOSTILE));
});

test('favourites: an address a speaker can play, the same check on both sides, and a button on a player that can start one', () => {
  const good = ['https://radio.example/live.mp3', 'http://radio.example:8000/', 'media-source://radio_browser/abc'];
  const bad = ['', 'radio.example', 'javascript:alert(1)', 'file:///etc/passwd', 'https://a b', 'media-source://', 'media-source://x', `https://x/${'a'.repeat(500)}`, null, 5, 'https://x/\n'];
  for (const [list, ok] of [[good, true], [bad, false]]) list.forEach((url) => assert.deepEqual([isMediaAddress(url), backendAddress(url)], [ok, ok], String(url).slice(0, 40)));
  const { cfg, d } = setup({ tweak: (c) => { c.music.favs = []; } });
  assert.deepEqual([edit.addFavourite(cfg, ' ', good[0]), edit.addFavourite(cfg, 'Jazz', 'nope'), edit.addFavourite(cfg, 'Jazz', ` ${good[0]} `)], ['name', 'url', null]);
  assert.equal(edit.addFavourite(cfg, 'Jazz', good[1]), null);
  assert.deepEqual(cfg.music.favs.map((fav) => fav.id), ['jazz', 'jazz_2']);
  assert.deepEqual(normalizeConfig(JSON.parse(serializeConfig(cfg)), d).music.favs, cfg.music.favs);
  assert.ok(edit.removeFavourite(cfg, 'jazz') && !edit.removeFavourite(cfg, 'jazz'));
  while (cfg.music.favs.length < FAVS_MAX) edit.addFavourite(cfg, 'Pop', good[0]);
  assert.equal(edit.addFavourite(cfg, 'Pop', good[0]), 'full');
  const guest = normalizeConfig({ ...JSON.parse(serializeConfig(cfg)), music: { ...cfg.music, favs: [{ id: 'jazz', name: 'Jazz' }] } }, d);
  assert.deepEqual(guest.music.favs, [{ id: 'jazz', name: 'Jazz' }], 'a paired device gets the name only');
  assert.deepEqual(toCommand('fav', 'jazz', 'media_player.x', { speakers: { 'media_player.x': {} } }), { command: 'media_player.play_favourite', entity: 'media_player.x', params: { favourite: 'jazz' } });
  const card = (features) => render({ state: { musicSel: 'media_01' }, tweak: (c, house) => { c.music.players = ['media_01']; house.speakers.media_01.features = features; } });
  assert.match(card(['play', 'media']), /data-action="fav" data-arg="jazz" data-val="media_01"/);
  assert.ok(!card(['play']).includes('data-action="fav"'), 'not on a player that cannot');
});

test('a favourite plays on the speaker that was chosen for it', () => {
  const ids = ['media_01', 'media_02', 'media_03'];
  const house = (features = ids.map(() => ['play', 'media'])) => (c, d) => {
    c.music.players = ids;
    c.music.preferred = 'media_01';
    ids.forEach((id, i) => Object.assign(d.speakers[id], { state: 'off', features: features[i] }));
  };
  const at = (state, tweak = house()) => {
    const html = render({ lang: 'en', state, tweak });
    return { on: (html.match(/data-action="fav" data-arg="\w+" data-val="(\w+)"/) || [])[1], choice: (html.match(/<select[^>]*data-input="fav-on"[\s\S]*?<\/select>/) || [''])[0] };
  };
  const first = at({});
  assert.equal(first.on, 'media_01', 'without a choice the one the card shows');
  ids.forEach((id) => assert.ok(first.choice.includes(`value="${id}"`), id));
  const chosen = at({ favOn: 'media_02' });
  assert.equal(chosen.on, 'media_02');
  assert.match(chosen.choice, /value="media_02" selected/);
  const off = house([['play', 'media'], ['play'], ['play', 'media']]);
  assert.equal(at({ favOn: 'media_02' }, off).on, 'media_01', 'not on one that cannot');
  assert.ok(!at({}, off).choice.includes('media_02'));
  assert.equal(at({}, house([['play'], ['play', 'media'], ['play', 'media']])).on, 'media_02', 'the card shows one that cannot');
  const gone = (c, d) => { house()(c, d); d.speakers.media_02.state = 'unavailable'; };
  assert.equal(at({ favOn: 'media_02' }, gone).on, 'media_01', 'nor on one that is away');
  const one = at({}, house([['play', 'media'], ['play'], ['play']]));
  assert.deepEqual(one, { on: 'media_01', choice: '' }, 'nothing to choose');
  const single = (c, d) => { house()(c, d); c.music.multi = false; };
  assert.deepEqual(at({ favOn: 'media_02' }, single), { on: 'media_01', choice: '' }, 'one speaker only');
  assert.ok(!isBlocked({ ...defaultLock(), enabled: true }, true, 'fav-on'), 'choosing changes nothing in the house');
  assert.ok(isBlocked({ ...defaultLock(), enabled: true }, true, 'fav'), 'playing does');
});
