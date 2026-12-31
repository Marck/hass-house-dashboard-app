// Leaving or bedtime: what the sheet lists, what one tap turns off, and undo after a tap for several devices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS } from '../../app/backend/commands.js';
import { MANY_MAX, pretend, tapCommand, undoOf } from '../../app/frontend/js/command.js';
import { leaveCommands, leavePicked, leaving } from '../../app/frontend/js/leave.js';
import { LAYOUTS, render, setup } from './helpers.js';

const lamp = (on, more = {}) => ({ nameKey: 'x', on, reachable: true, dims: false, brightness: null, ...more });
const speaker = (state, features = ['play', 'stop']) => ({ kind: 'speaker', nameKey: 'x', state, features, volume: 10 });
const music = (players) => ({ multi: true, players, names: {}, members: {}, preferred: null, show: [], favs: [] });

function house() {
  const d = {
    rooms: {
      hall: { lights: ['light.a', 'light.b', 'light.off'], climate: ['climate.ac'], speakers: [], door: { open: true } },
      office: { lights: ['light.a', 'light.fixed', 'light.gone'], climate: ['climate.heat', 'climate.rest'], speakers: ['media_player.x'], door: { open: false, unknown: true } },
    },
    lights: { 'light.a': lamp(true, { dims: true, brightness: 40 }), 'light.b': lamp(true), 'light.off': lamp(false), 'light.fixed': lamp(true), 'light.gone': lamp(true, { reachable: false }) },
    climate: { 'climate.ac': { kind: 'ac', on: true, mode: 'fan' }, 'climate.heat': { kind: 'heating', on: true, mode: 'heat' }, 'climate.rest': { kind: 'heating', on: false, mode: 'heat' } },
    speakers: { 'media_player.x': speaker('playing'), 'media_player.y': speaker('paused'), 'media_player.z': speaker('playing', ['stop']) },
    tempGroups: [], machines: [{ id: 'm', state: 'running' }, { id: 'n', state: 'done' }],
    entityOptions: { 'light.fixed': { readOnly: true } },
  };
  return { d, cfg: { music: music(['media_player.x', 'media_player.y', 'media_player.z']) } };
}

test('what is still on: lamps per room, each speaker that plays and each climate device; a device in two rooms counts once', () => {
  const { d, cfg } = house();
  const now = leaving(d, cfg);
  assert.deepEqual(now.off.map(({ key, ids }) => [key, ids]), [
    ['lights:hall', ['light.a', 'light.b']], ['music:media_player.x', ['media_player.x']], ['music:media_player.z', ['media_player.z']],
    ['climate:climate.ac', ['climate.ac']], ['climate:climate.heat', ['climate.heat']],
  ]);
  assert.deepEqual([now.kept, now.open, now.unsure, now.running.map((m) => m.id)], [1, ['hall'], ['office'], ['m']]);
});

test('heating is only turned off when somebody ticks it; the rest until somebody unticks it', () => {
  const { d, cfg } = house();
  const { off } = leaving(d, cfg);
  const keys = (picks) => leavePicked(off, picks).map(({ key }) => key);
  assert.ok(!keys().includes('climate:climate.heat') && keys().length === off.length - 1);
  assert.ok(keys({ 'climate:climate.heat': true }).includes('climate:climate.heat') && !keys({ 'lights:hall': false }).includes('lights:hall'));
});

test('the commands: each one the backend knows, music paused where it can, never more devices than it takes', () => {
  const { d, cfg } = house();
  const { off } = leaving(d, cfg);
  const cmds = leaveCommands(d, cfg, off);
  assert.deepEqual(cmds, [
    { command: 'light.turn_off', entities: ['light.a', 'light.b'] },
    { command: 'media_player.media_pause', entity: 'media_player.x' }, { command: 'media_player.media_stop', entity: 'media_player.z' },
    { command: 'climate.set_hvac_mode', entities: ['climate.ac', 'climate.heat'], params: { hvac_mode: 'off' } },
  ]);
  cmds.forEach((cmd) => assert.ok(COMMANDS[cmd.command] && COMMANDS[cmd.command].class === 'everyday' && (!cmd.entities || COMMANDS[cmd.command].many), cmd.command));
  const many = Array.from({ length: MANY_MAX + 1 }, (_, i) => `light.l${i}`);
  assert.deepEqual(leaveCommands(d, cfg, [{ kind: 'lights', ids: many }]).map((cmd) => cmd.entities.length), [MANY_MAX, 1]);
});

test('undo puts each device back as it was: the brightness, the mode, and only what the tap changed', () => {
  const { d, cfg } = house();
  assert.deepEqual(undoOf({ command: 'light.turn_off', entities: ['light.a', 'light.b'] }, d), [
    { command: 'light.turn_on', entities: ['light.a'], params: { brightness_pct: 40 } }, { command: 'light.turn_on', entities: ['light.b'] },
  ]);
  assert.deepEqual(undoOf({ command: 'light.turn_on', entities: ['light.off', 'light.a'] }, d), [{ command: 'light.turn_off', entities: ['light.off'] }]);
  const all = undoOf({ command: 'light.all_off' }, d).flatMap((cmd) => cmd.entities);
  assert.deepEqual(all.sort(), ['light.a', 'light.b'], 'not a read-only lamp, one that does not answer or one that was off');
  assert.deepEqual(undoOf({ command: 'climate.set_hvac_mode', entities: ['climate.ac', 'climate.heat'], params: { hvac_mode: 'off' } }, d), [
    { command: 'climate.set_hvac_mode', entities: ['climate.ac'], params: { hvac_mode: 'fan_only' } }, { command: 'climate.set_hvac_mode', entities: ['climate.heat'], params: { hvac_mode: 'heat' } },
  ]);
  for (const cmd of [null, {}, { command: 'light.turn_off', entity: 'light.a' }, { command: 'scene.turn_on', entity: 'scene.x' }, { command: 'light.turn_off', entities: ['light.a'] }]) assert.deepEqual(undoOf(cmd, d), []);
  assert.equal(undoOf({ command: 'light.turn_off', entities: ['light.a'] }, d, 1).length, 1, 'the sheet names several things, so one lamp counts too');
  assert.deepEqual(undoOf({ command: 'media_player.media_pause', entity: 'media_player.x' }, d, 1), [{ command: 'media_player.media_play', entity: 'media_player.x' }]);
  const cmds = leaveCommands(d, cfg, leaving(d, cfg).off);
  cmds.flatMap((cmd) => undoOf(cmd, d, 1)).forEach((cmd) => assert.ok(COMMANDS[cmd.command], cmd.command));
});

test('the demo does it in its own house, and undo brings that back', () => {
  const { d, cfg } = setup();
  const before = JSON.stringify([d.lights, d.climate, d.speakers]);
  const { off } = leaving(d, cfg);
  assert.ok(off.length > 3);
  const cmds = leaveCommands(d, cfg, off);
  const back = cmds.flatMap((cmd) => undoOf(cmd, d, 1));
  cmds.forEach((cmd) => pretend(d, cmd));
  assert.deepEqual(leaving(d, cfg).off, []);
  back.forEach((cmd) => pretend(d, cmd));
  assert.equal(JSON.stringify([d.lights, d.climate, d.speakers]), before);
  const room = Object.keys(d.rooms).find((id) => d.rooms[id].lights.length > 1);
  const cmd = tapCommand('lights-all', room, '', d);
  const undo = undoOf(cmd, d);
  pretend(d, cmd);
  undo.forEach((one) => pretend(d, one));
  assert.equal(JSON.stringify([d.lights, d.climate, d.speakers]), before, 'a whole room');
});

test('the sheet in every layout and both languages: the lines, one button, and calm when there is nothing', () => {
  LAYOUTS.forEach((layout) => ['en', 'nl'].forEach((lang) => {
    const html = render({ lang, state: { layout, leaving: true, leavePick: {} } });
    assert.match(html, /data-action="leave-go"/);
    assert.ok(!/undefined|NaN|\[object/.test(html), `${layout} ${lang}`);
    assert.match(render({ lang, state: { layout } }), /data-action="leave"/, 'the way in');
  }));
  const calm = render({ state: { leaving: true, leavePick: {} }, tweak: (cfg, d) => {
    Object.values(d.lights).forEach((l) => { l.on = false; });
    Object.values(d.climate).forEach((c) => { c.on = false; });
    Object.values(d.speakers).forEach((p) => { p.state = 'idle'; });
    Object.values(d.roomDefs).forEach((room) => { if (room.door) room.door.open = false; });
    d.machines = [];
  } });
  assert.ok(!calm.includes('data-action="leave-go"'));
  const none = render({ state: { leaving: true, leavePick: Object.fromEntries(leaving(...Object.values((({ d, cfg }) => ({ d, cfg }))(setup()))).off.map(({ key }) => [key, false])) } });
  assert.match(none, /disabled[^>]*data-action="leave-go"/);
});
