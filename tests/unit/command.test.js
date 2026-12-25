// Step 10, B5: a tap on a live control becomes one allowlisted command for the
// backend, and the backend's answer becomes what the screen says. Nothing is
// switched in the browser: the state comes back from Home Assistant.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toCommand, tapCommand, NOTHING, answerOf } from '../../app/frontend/js/command.js';
import { COMMANDS } from '../../app/backend/commands.js';
import { dictionaries } from '../../app/frontend/js/i18n/index.js';

function house() {
  return {
    lights: { 'light.a': { on: true, reachable: true }, 'light.b': { on: false, reachable: true }, 'light.c': { on: false, reachable: false } },
    switches: { 'switch.a': { on: false } },
    climate: {
      'climate.a': { on: true, mode: 'cool', min: 16, max: 30, step: 0.5, settable: true },
      'climate.b': { on: false, mode: 'heat', min: 7, max: 35, step: 0.5, settable: true },
      'climate.c': { on: true, mode: 'heat', min: 7, max: 35, step: 0.5, settable: false },
    },
    speakers: { 'media_player.a': { state: 'playing' }, 'media_player.b': { state: 'paused' } },
  };
}

const cases = [
  ['light', 'light.a', '', { command: 'light.turn_off', entity: 'light.a' }],
  ['light', 'light.b', '', { command: 'light.turn_on', entity: 'light.b' }],
  ['switch', 'switch.a', '', { command: 'switch.turn_on', entity: 'switch.a' }],
  ['power-on', 'switch.a', '', { command: 'switch.turn_on', entity: 'switch.a' }],
  ['scene', 'all-off', '', { command: 'light.all_off' }],
  ['climate', 'climate.a', '', { command: 'climate.set_hvac_mode', entity: 'climate.a', params: { hvac_mode: 'off' } }],
  ['climate', 'climate.b', '', { command: 'climate.set_hvac_mode', entity: 'climate.b', params: { hvac_mode: 'heat' } }],
  ['ac-mode', 'climate.a', 'dry', { command: 'climate.set_hvac_mode', entity: 'climate.a', params: { hvac_mode: 'dry' } }],
  ['ac-mode', 'climate.a', 'fan', { command: 'climate.set_hvac_mode', entity: 'climate.a', params: { hvac_mode: 'fan_only' } }],
  ['ac-fan', 'climate.a', 'low', { command: 'climate.set_fan_mode', entity: 'climate.a', params: { fan_mode: 'low' } }],
  ['climate-target', 'climate.a', '21.3', { command: 'climate.set_temperature', entity: 'climate.a', params: { temperature: 21.5 } }],
  ['climate-target', 'climate.a', '99', { command: 'climate.set_temperature', entity: 'climate.a', params: { temperature: 30 } }],
  ['music', 'toggle', 'media_player.a', { command: 'media_player.media_pause', entity: 'media_player.a' }],
  ['music', 'toggle', 'media_player.b', { command: 'media_player.media_play', entity: 'media_player.b' }],
  ['music', 'next', 'media_player.a', { command: 'media_player.media_next_track', entity: 'media_player.a' }],
  ['music', 'prev', 'media_player.a', { command: 'media_player.media_previous_track', entity: 'media_player.a' }],
  ['music', 'stop', 'media_player.a', { command: 'media_player.media_stop', entity: 'media_player.a' }],
  ['volume', 'media_player.b', '42', { command: 'media_player.volume_set', entity: 'media_player.b', params: { volume_level: 0.42 } }],
];

test('a live control becomes exactly one command', () => {
  for (const [name, arg, val, want] of cases) {
    assert.deepEqual(toCommand(name, arg, val, house()), want, `${name} ${arg} ${val}`);
  }
});

test('every command the browser can ask for is one the backend knows', () => {
  for (const [name, arg, val] of cases) {
    const cmd = toCommand(name, arg, val, house());
    assert.ok(Object.hasOwn(COMMANDS, cmd.command), cmd.command);
    assert.equal('entity' in cmd, !COMMANDS[cmd.command].group, cmd.command);
    if (cmd.entity) assert.equal(cmd.entity.split('.')[0], cmd.command.split('.')[0]);
    Object.keys(cmd.params || {}).forEach((k) => assert.ok(Object.hasOwn(COMMANDS[cmd.command].params, k), `${cmd.command} ${k}`));
  }
});

test('what has no command in step 10 stays unsent', () => {
  const none = [
    ['zone', 'zone.a', ''], // watering: no device yet
    ['lights-all', 'room', ''], // several devices: tapCommand
    ['scene', 'evening', ''], ['scene', 'ac-off', ''], ['scene', 'string-lights', ''],
    ['music', 'loudness', 'media_player.a'], ['music', 'toggle', 'temp:1'], ['music-group', '', ''],
    ['ac-preset', 'climate.a', 'eco'],
    ['light', 'light.missing', ''], ['switch', 'switch.missing', ''], ['climate', 'climate.missing', ''],
    ['climate-target', 'climate.c', '20'], // no settable target
    ['climate-target', 'climate.a', 'warm'], ['volume', 'media_player.a', 'x'],
    ['ac-mode', 'climate.a', ''], ['ac-fan', 'climate.a', ''],
  ];
  for (const [name, arg, val] of none) assert.equal(toCommand(name, arg, val, house()), null, `${name} ${arg} ${val}`);
});

test('a tap for several devices is one command with the devices that would change, and never a read-only one', () => {
  const h = { ...house(), rooms: { room: { lights: ['light.a', 'light.b', 'light.c'] }, dark: { lights: ['light.b', 'light.c', 'light.e'] }, out: { outdoor: true, lights: ['light.b', 'light.d', 'light.e'] } } };
  h.lights['light.d'] = { on: true, reachable: true };
  h.lights['light.e'] = { on: false, reachable: true };
  h.climate['climate.a'].kind = 'heating';
  h.climate['climate.b'].kind = 'heating';
  h.climate['climate.c'].kind = 'heating';
  const tap = (name, arg) => tapCommand(name, arg, '', h);
  assert.deepEqual(tap('lights-all', 'room'), { command: 'light.turn_off', entity: 'light.a' }, 'any on: off, and one device is a plain command');
  assert.deepEqual(tap('lights-all', 'dark'), { command: 'light.turn_on', entities: ['light.b', 'light.e'] }, 'none on: on, not the unreachable one');
  assert.deepEqual(tap('scene', 'outside-on'), { command: 'light.turn_on', entities: ['light.b', 'light.e'] });
  assert.deepEqual(tap('scene', 'evening'), tap('scene', 'outside-on'));
  assert.deepEqual(tap('scene', 'outside-off'), { command: 'light.turn_off', entity: 'light.d' });
  assert.deepEqual(tap('scene', 'heating-off'), { command: 'climate.set_hvac_mode', entities: ['climate.a', 'climate.c'], params: { hvac_mode: 'off' } }, 'only what is on');
  assert.equal(tap('scene', 'ac-off'), NOTHING);
  assert.deepEqual(tap('scene', 'all-off'), { command: 'light.all_off' });
  for (const cmd of [tap('lights-all', 'dark'), tap('scene', 'heating-off')]) assert.equal(COMMANDS[cmd.command].many, true, 'the backend takes several for it');
  h.entityOptions = { 'light.b': { readOnly: true }, 'light.e': { readOnly: true } };
  assert.deepEqual([tap('lights-all', 'dark'), tap('scene', 'outside-on')], [NOTHING, NOTHING], 'nothing to switch');
  assert.deepEqual([tap('zone', 'zone.a'), tap('scene', 'string-lights'), tap('lights-all', 'missing')], [null, null, null], 'no command at all');
});

test('an unreachable light is not sent', () => {
  assert.equal(toCommand('light', 'light.c', '', house()), null);
});

test('the answer never claims success it did not see', () => {
  assert.deepEqual(answerOf(200, { outcome: 'done' }), {});
  assert.deepEqual(answerOf(200, { outcome: 'accepted' }), {});
  assert.equal(answerOf(200, { outcome: 'unknown' }).toast, 'toast.cmdUnknown');
  assert.equal(answerOf(200, { outcome: 'failed' }).toast, 'toast.cmdFailed');
  assert.equal(answerOf(200, {}).toast, 'toast.cmdFailed');
  assert.equal(answerOf(0, null).toast, 'toast.cmdFailed');
  assert.equal(answerOf(500, null).toast, 'toast.cmdFailed');
});

test('refusals say why', () => {
  const want = [
    [503, 'commands are off', 'toast.readOnly'],
    [503, 'commands are stopped', 'toast.cmdStopped'],
    [503, 'Home Assistant not connected', 'toast.cmdNoHa'],
    [404, null, 'toast.readOnly'], // a backend without the command route
    [405, null, 'toast.readOnly'], // a backend without sign-in has no command routes
    [403, 'household PIN needed', 'toast.cmdHousehold'],
    [403, 'not allowed on this tablet', 'toast.cmdNotAllowed'],
    [403, 'entity is read-only', 'toast.readOnlyEntity'],
    [403, 'entity not enabled for commands', 'toast.cmdNotEnabled'],
    [403, 'confirmation not valid', 'toast.cmdConfirmAgain'],
    [403, 'watering is not turned on', 'toast.cmdFailed'],
    [409, 'entity unavailable', 'toast.cmdUnavailable'],
    [409, 'unknown entity', 'toast.cmdUnavailable'],
    [429, 'limit reached', 'toast.cmdWait'],
    [401, 'sign in', 'toast.cmdSignIn'],
    [400, 'out of range', 'toast.cmdFailed'],
  ];
  for (const [status, error, toast] of want) assert.equal(answerOf(status, error ? { error } : null).toast, toast, `${status} ${error}`);
  assert.deepEqual(answerOf(403, { error: 'locked' }), { locked: true });
});

test('a confirmed command asks first and keeps the id it was given', () => {
  assert.deepEqual(answerOf(428, { error: 'confirm first', confirm: 'abc', expires: 30 }), { toast: 'toast.cmdConfirm', confirm: 'abc', expires: 30 });
  assert.equal(answerOf(428, { error: 'confirm first' }).toast, 'toast.cmdFailed');
  assert.equal(answerOf(428, { confirm: 7 }).toast, 'toast.cmdFailed');
});

test('every toast it names exists in English and Dutch', () => {
  const keys = new Set();
  const answers = [[200, { outcome: 'unknown' }], [200, { outcome: 'failed' }], [428, { confirm: 'x', expires: 30 }]];
  ['commands are off', 'commands are stopped', 'Home Assistant not connected', 'household PIN needed', 'not allowed on this tablet',
    'entity is read-only', 'entity not enabled for commands', 'confirmation not valid', 'entity unavailable', 'x']
    .forEach((error) => [403, 503, 409].forEach((st) => answers.push([st, { error }])));
  [401, 404, 429, 400, 0].forEach((st) => answers.push([st, null]));
  answers.forEach(([st, body]) => { const a = answerOf(st, body); if (a.toast) keys.add(a.toast); });
  keys.add('toast.cmdNotYet');
  for (const key of keys) {
    assert.ok(key in dictionaries.en, `en ${key}`);
    assert.ok(key in dictionaries.nl, `nl ${key}`);
  }
});
