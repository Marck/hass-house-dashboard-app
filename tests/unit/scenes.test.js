import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { buildLive } from '../../app/frontend/js/live.js';
import { areaByName } from '../../app/frontend/js/place.js';
import { toCommand } from '../../app/frontend/js/command.js';
import { defaultConfig } from '../../app/frontend/js/config.js';
import { applyConfig, chosenScenes, roomEntities } from '../../app/frontend/js/model.js';
import { roomPlayers } from '../../app/frontend/js/music.js';
import { cleanState } from '../../app/backend/ha.js';
import { LAYOUTS, render, setup } from './helpers.js';

const AREAS = [{ id: 'study', name: 'Study', floor: 'g' }, { id: 'lounge', name: 'Lounge Room', floor: 'g' }, { id: 'lounge2', name: 'Lounge', floor: 'g' }];
const entity = (id, name, area = null) => ({ id, domain: id.split('.')[0], name, area, hidden: false });
const REGISTRY = {
  floors: [{ id: 'g', name: 'Ground', level: 0 }], areas: AREAS, devices: 0,
  entities: [
    entity('scene.reading', 'Study - Reading'), entity('scene.film', 'Lounge room - Film'), entity('scene.party', 'Party <b>'), entity('scene.gone', 'Study - Old', 'lounge'),
    entity('script.cinema', 'Lounge room - Cinema'), entity('script.busy', 'Clean up'),
    entity('media_player.study', 'Study'), entity('media_player.all', 'Study speakers'), entity('light.x', 'Study'),
  ],
};
const speaker = (s, title) => ({ s, a: { device_class: 'speaker', supported_features: 16389, volume_level: 0.4, ...(title ? { media_title: title } : {}) }, lc: 1 });
const STATES = {
  'scene.reading': { s: 'ready', a: {}, lc: null }, 'scene.film': { s: 'ready', a: {}, lc: null }, 'scene.party': { s: 'ready', a: {}, lc: null }, 'scene.gone': { s: 'unavailable', a: {}, lc: null },
  'script.cinema': { s: 'ready', a: {}, lc: null }, 'script.busy': { s: 'running', a: {}, lc: null },
  'media_player.study': speaker('paused', 'Song'), 'media_player.all': speaker('idle'), 'light.x': { s: 'off', a: {}, lc: 1 },
};
function live(tweak) {
  const d = createFixture();
  d.live = true;
  buildLive(d, REGISTRY, structuredClone(STATES));
  const cfg = defaultConfig(d);
  if (tweak) tweak(cfg);
  applyConfig(d, cfg);
  return { d, cfg };
}

test('a scene reaches the browser by name only: never when it last ran', () => {
  const at = '2026-10-28T17:53:31.006916+00:00';
  assert.deepEqual(cleanState({ s: at, a: { friendly_name: 'Reading', entity_id: ['switch.x'] }, lc: 5 }, 'scene.reading'), { s: 'ready', a: { friendly_name: 'Reading' }, lc: null });
  assert.equal(cleanState({ s: 'unknown', a: {}, lc: 5 }, 'scene.reading').s, 'ready', 'one that never ran can be started');
  assert.equal(cleanState({ s: 'unavailable', a: {}, lc: 5 }, 'scene.reading').s, 'unavailable');
  assert.equal(cleanState({ s: 'on', a: {}, lc: 5 }, 'light.x').lc, 5, 'other entities keep theirs');
});

test('a speaker or scene without an area belongs to the room it is named after, and to no other', () => {
  const at = (kind, name) => (areaByName(kind, name, AREAS) || { id: null }).id;
  assert.equal(at('speaker', 'lounge room'), 'lounge');
  assert.equal(at('speaker', 'Study speakers'), null, 'a speaker needs the whole name');
  assert.equal(at('scene', 'Lounge room - Film'), 'lounge', 'the longest name that fits');
  assert.equal(at('scene', 'Studying'), null);
  assert.equal(at('scene', 'Study'), null);
  assert.equal(at('light', 'Study'), null, 'lights keep to Home Assistant');
  const { d, cfg } = live();
  const study = roomEntities(d, cfg.rooms.study).list;
  assert.deepEqual(study.map((e) => [e.id, e.via]), [['scene.reading', 'name'], ['media_player.study', 'name']]);
  assert.deepEqual([...d.rooms.lounge.scenes].sort(), ['scene.film', 'scene.gone', 'script.cinema'], 'an area in Home Assistant wins');
});

test('no scene is a button until a person chose it; the demo shows its own', () => {
  assert.deepEqual(chosenScenes(live().d), []);
  const { d } = live((cfg) => { cfg.entities = { 'scene.reading': { commands: true }, 'scene.film': { commands: true, readOnly: true }, 'scene.missing': { commands: true }, 'scene.party': { ignoreOffline: true } }; });
  assert.deepEqual(chosenScenes(d), ['scene.reading']);
  assert.deepEqual(chosenScenes(setup().d), ['scene_01', 'scene_02']);
});

test('a scene button is one command for that scene, and none when it is unavailable', () => {
  const { d } = live();
  assert.deepEqual(toCommand('ha-scene', 'scene.reading', '', d), { command: 'scene.turn_on', entity: 'scene.reading' });
  assert.equal(toCommand('ha-scene', 'scene.gone', '', d), null);
  assert.equal(toCommand('ha-scene', 'scene.missing', '', d), null);
});

test('home shows every chosen scene, a room its own without the room name', () => {
  const buttons = (html) => [...html.matchAll(/data-action="ha-scene" data-arg="([^"]+)"[^>]*>.*?<span>([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]);
  LAYOUTS.forEach((layout) => assert.deepEqual(buttons(render({ state: { layout } })), [['scene_02', 'Focus'], ['scene_01', 'Movie night']], layout));
  const sheet = (html) => html.slice(html.indexOf('class="sheet"'));
  const named = { tweak: (cfg, d) => { Object.assign(d.scenes.scene_01, { nameKey: { text: 'Lounge - TV <i>' }, shortKey: { text: 'TV <i>' } }); } };
  assert.deepEqual(buttons(sheet(render({ ...named, state: { room: 'room_01' } }))), [['scene_01', 'TV &lt;i&gt;']]);
  assert.deepEqual(buttons(sheet(render({ state: { room: 'room_02' } }))), []);
});

test('the settings list every scene and script with its kind, and choosing one is one tap', () => {
  const html = (state) => render({ state: { settings: true, settingsTab: 'household', ...state }, tweak: (cfg, d) => {
    d.scenes['script.cinema'] = { nameKey: { text: 'A cinema <i>' }, shortKey: null, reachable: true, running: false };
    cfg.entities = { scene_01: { commands: true } };
  } });
  const rows = [...html({}).matchAll(/<b>([^<]*)<\/b><small>(Scene|Script) ·.*?aria-checked="(\w+)"[^>]*data-action="entity-commands" data-arg="([^"]+)"/gs)].map((m) => m.slice(1).join(' | '));
  assert.deepEqual(rows, ['Focus | Scene | false | scene_02', 'Movie night | Scene | true | scene_01', 'A cinema &lt;i&gt; | Script | false | script.cinema']);
  assert.equal(html({ confirm: 'cmd:scene_02' }), html({}), 'nothing on the screen waits for a second tap');
  assert.ok(html({}).includes('A script can do anything in Home Assistant'));
  assert.ok(!render({ state: { settings: true, settingsTab: 'household' } }).includes('A script can do anything'), 'no scripts, no warning about them');
});

test('a room plays its own speakers; one that plays along with a group is played through the group', () => {
  const { d, cfg } = setup();
  const of = (id) => roomPlayers(d, cfg, id).map((p) => [p.target.id, p.speakers]);
  assert.deepEqual(of('room_01'), [['media_01', ['media_01']]]);
  assert.deepEqual(of('room_07'), [['media_06', ['media_03']]], 'the upstairs group plays there');
  d.speakers.media_03.titleKey = 'music.track';
  assert.deepEqual(of('room_07'), [['media_03', ['media_03']]], 'something of its own');
  d.tempGroups.push({ id: 'temp_01', members: ['media_07', 'media_08'] });
  d.speakers.media_07.state = 'playing';
  assert.deepEqual(of('room_05'), [['temp_01', ['media_07']]]);
  cfg.music.players = cfg.music.players.filter((id) => id !== 'media_01');
  assert.deepEqual(of('room_01'), [], 'a player the dashboard does not manage');
  assert.deepEqual(roomPlayers(live().d, live().cfg, 'study').map((p) => p.target.id), ['media_player.study']);
});

test('the music of a room: its title, buttons for the target and a volume for the speaker in that room only', () => {
  LAYOUTS.forEach((layout) => {
    const html = render({ state: { room: 'room_07', layout } });
    const card = html.slice(html.indexOf('class="room-music"'));
    const section = card.slice(0, card.indexOf('</ul>'));
    assert.deepEqual([...section.matchAll(/data-action="music" data-arg="(\w+)" data-val="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`), ['prev media_06', 'toggle media_06', 'next media_06'], layout);
    assert.deepEqual([...section.matchAll(/data-input="volume" data-arg="(\w+)"/g)].map((m) => m[1]), ['media_03'], layout);
    assert.match(section, /class="member-name">Bedroom/);
  });
  assert.ok(!render({ state: { room: 'room_04' } }).includes('room-music'), 'a room without a speaker has no music section');
  const gone = render({ state: { room: 'room_01' }, tweak: (cfg, d) => { d.speakers.media_01.state = 'unavailable'; } });
  const sheet = gone.slice(gone.indexOf('class="room-music"'));
  assert.ok(sheet.includes('is unavailable') && !sheet.slice(0, sheet.indexOf('</ul>')).includes('data-action="music"'));
});

test('a script is a button like a scene: it says when it runs, never when it last ran', () => {
  const clean = (s) => cleanState({ s, a: { friendly_name: 'Cinema', last_triggered: '2026-10-28T17:53:31+00:00', current: 1 }, lc: 5 }, 'script.cinema');
  assert.deepEqual(clean('off'), { s: 'ready', a: { friendly_name: 'Cinema' }, lc: null });
  assert.deepEqual(clean('on'), { s: 'running', a: { friendly_name: 'Cinema' }, lc: null });
  assert.equal(clean('unavailable').s, 'unavailable');
  const { d } = live((cfg) => { cfg.entities = { 'script.cinema': { commands: true }, 'script.busy': { commands: true } }; });
  assert.deepEqual(chosenScenes(d), ['script.cinema', 'script.busy']);
  assert.deepEqual(toCommand('ha-scene', 'script.cinema', '', d), { command: 'script.turn_on', entity: 'script.cinema' });
  assert.equal(toCommand('ha-scene', 'script.busy', '', d), null, 'a running script is not started again');
});

test('a running script shows that it runs and waits for its end', () => {
  const button = (running) => {
    const html = render({ tweak: (cfg, d) => {
      d.scenes['script.cinema'] = { nameKey: { text: 'Cinema <i>' }, shortKey: null, reachable: true, running };
      cfg.entities = { 'script.cinema': { commands: true } };
    } });
    return html.match(/<button[^>]*data-arg="script\.cinema"[^>]*>.*?<span>([^<]*)<\/span>/);
  };
  assert.equal(button(false)[1], 'Cinema &lt;i&gt;');
  assert.ok(!button(false)[0].includes('disabled'));
  assert.equal(button(true)[1], 'Cinema &lt;i&gt;, running');
  assert.ok(button(true)[0].includes(' disabled'));
});
