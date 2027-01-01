// A paired tablet that hangs where guests use it: what it receives without the
// household PIN, with it, and after it closes; and what it can switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { createCommands, openedEntities, HOUSEHOLD_IDLE_MS } from '../../app/backend/commands.js';
import { createConfigStore } from '../../app/backend/config-store.js';
import { jsonFile } from '../../app/backend/devices.js';
import { privateEntities, privateParts, shapeRegistry, withoutPrivate, PRIVATE_DOMAINS } from '../../app/backend/ha.js';

// Home Assistant's registry: a camera, an alarm panel and a lock with what they bring along, and a room.
const RAW = [
  { entity_id: 'camera.nursery', device_id: 'cam' },
  { entity_id: 'binary_sensor.nursery_person', device_id: 'cam', device_class: 'occupancy' },
  { entity_id: 'switch.nursery_privacy_mode', device_id: 'cam' },
  { entity_id: 'light.nursery_indicator', device_id: 'cam' },
  { entity_id: 'sensor.nursery_temperature', device_id: 'cam', device_class: 'temperature' },
  { entity_id: 'sensor.nursery_humidity', device_id: 'cam', translation_key: 'humidity' },
  { entity_id: 'alarm_control_panel.house', device_id: 'alarm' },
  { entity_id: 'binary_sensor.house_ready', device_id: 'alarm' },
  { entity_id: 'lock.front', device_id: 'lock' },
  { entity_id: 'sensor.front_last_opened_by', device_id: 'lock' },
  { entity_id: 'binary_sensor.hall_motion', device_id: 'pir', device_class: 'motion' },
  { entity_id: 'light.lamp', device_id: 'lamp' },
  { entity_id: 'light.other', device_id: 'other' },
  { entity_id: 'media_player.speaker', device_id: 'spk' },
  { entity_id: 'light.no_device', device_id: null },
  { entity_id: 'script.cinema', device_id: null },
  { entity_id: 'script.report', device_id: null },
];
const PRIVATE = ['alarm_control_panel.house', 'binary_sensor.house_ready', 'binary_sensor.nursery_person', 'camera.nursery', 'light.nursery_indicator', 'lock.front', 'script.cinema', 'script.report', 'sensor.front_last_opened_by', 'switch.nursery_privacy_mode'];
const CAMERA_PARTS = ['binary_sensor.nursery_person', 'camera.nursery', 'light.nursery_indicator', 'switch.nursery_privacy_mode'];
const ALL = RAW.map((e) => e.entity_id).sort();
const VISIBLE = ALL.filter((id) => !PRIVATE.includes(id));

test('everything on a camera, alarm panel or lock is private, except its climate readings', () => {
  assert.deepEqual([...privateEntities(RAW)].sort(), PRIVATE);
  assert.deepEqual(privateParts(RAW).get('light.nursery_indicator'), ['camera.nursery']);
  assert.equal(privateParts(RAW).has('light.no_device'), false);
  assert.deepEqual([...privateEntities(RAW.filter((e) => e.device_id === 'pir'))], [], 'a motion sensor of its own stays visible');
});

test('a visible lock or camera does not take along what is private for another reason', () => {
  const raw = [
    { entity_id: 'lock.front', device_id: 'l' },
    { entity_id: 'sensor.front_battery', device_id: 'l' },
    { entity_id: 'sensor.front_signal', device_id: 'l', platform: 'zha', translation_key: 'rssi' },
    { entity_id: 'device_tracker.front', device_id: 'l' },
    { entity_id: 'sensor.front_port', device_id: 'l', platform: 'unifi' },
  ];
  const ha = { privateIds: () => privateEntities(raw), privateParts: () => privateParts(raw) };
  const commands = createCommands({ ha, household: () => ({ entities: { 'lock.front': { guest: true } } }), enabled: false });
  assert.deepEqual(raw.map((e) => e.entity_id).filter((id) => !commands.isPrivate(id)), ['lock.front', 'sensor.front_battery']);
});

async function house({ only = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'guest-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const log = { info() {}, warn() {}, error() {} };
  let clock = Date.now();
  const states = Object.fromEntries(ALL.map((id) => [id, { s: id.startsWith('light.') ? 'on' : 'x', a: { supported_features: 16384 }, lc: 1 }]));
  const shaped = shapeRegistry({ entities: RAW.map((e) => ({ name: e.entity_id, ...e })), devices: [...new Set(RAW.map((e) => e.device_id).filter(Boolean))].map((id) => ({ id, name: `device ${id}` })) });
  const ids = privateEntities(RAW);
  const listeners = new Set();
  let lost = null; // when Home Assistant went away
  const ha = {
    status: () => ({ state: 'connected' }), connected: () => true, states: () => (lost ? null : states), last: () => (lost ? { at: lost, states } : null), registry: () => shaped,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, onContext: () => () => {},
    entity: () => ({ hidden: false, disabled: false, category: null }), rawState: (id) => states[id] || null,
    privateIds: () => ids, privateParts: () => privateParts(RAW),
    guestRegistry: (exempt) => withoutPrivate(shaped, (id) => !exempt.has(id) && (ids.has(id) || PRIVATE_DOMAINS.includes(id.split('.')[0]))),
  };
  const callers = { tablet: { kind: 'device', name: 'wall', id: 'd1' }, person: { kind: 'person', name: 'P', sub: 'p', key: 'k', signedIn: clock } };
  const auth = { handle: async () => false, handleApi: async () => false, foreign: () => false, session: (req) => callers[req.headers['x-caller']] || null };
  let commands = null;
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')), isPrivate: (id) => commands.isPrivate(id) });
  const calls = [];
  commands = createCommands({
    ha, household: () => configStore.get().config || {}, enabled: true, only, devices: () => [{ id: 'd1' }], now: () => clock, log, settleMs: 0,
    call: async (domain, service, data, entity) => { calls.push(`${domain}.${service} ${entity}`); return { context: 'c' }; },
  });
  const costHistory = { read: async () => ({ days: Object.fromEntries(ALL.map((id) => [id, { 1000: 1.5 }])) }) }; // of every entity there is
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, configStore, commands, log, costHistory, energy: { snapshot: () => ({}) } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const options = (method, path, caller) => ({ host: '127.0.0.1', port: server.address().port, path, method, headers: { 'x-caller': caller } });
  const ask = (method, path, caller, json) => new Promise((done) => {
    const req = request(options(method, path, caller), (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode, text: body, body: JSON.parse(body || 'null') }));
    });
    req.end(json ? JSON.stringify(json) : undefined);
  });
  const streams = [];
  const stream = (caller) => new Promise((done) => {
    const got = { text: '' };
    const req = request(options('GET', '/api/ha/stream', caller), (res) => { res.on('data', (c) => { got.text += c; }); res.on('error', () => {}); done(got); });
    req.on('error', () => {});
    req.end();
    streams.push(req);
  });
  return {
    ask, stream, calls, commands, change: (change) => listeners.forEach((fn) => fn(change)), later: (ms) => { clock += ms; }, lose: () => { lost = 5; },
    close() { streams.forEach((r) => r.destroy()); commands.close(); server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
const settle = () => new Promise((done) => { setTimeout(done, 40); });
const keys = (res) => Object.keys(res.body).sort();
const named = (text, ids) => ids.filter((id) => text.includes(id));

test('the last known states, while Home Assistant is away, are as private as the live ones', async () => {
  const h = await house();
  try {
    await h.ask('PUT', '/api/tablet/pin', 'person', { device: 'd1', which: 'household', pin: '246810' });
    h.lose();
    const [tablet, person] = [await h.stream('tablet'), await h.stream('person')];
    await settle();
    assert.match(tablet.text, /^event: last\ndata: \{"at":5,"states":\{/);
    assert.ok(tablet.text.includes('light.lamp'));
    assert.deepEqual(named(tablet.text, PRIVATE), []);
    assert.notDeepEqual(named(person.text, PRIVATE), [], 'a person gets them all');
  } finally {
    h.close();
  }
});

test('a tablet receives nothing of cameras, alarm or locks until the household PIN, and again nothing after', async () => {
  const h = await house();
  try {
    await h.ask('PUT', '/api/tablet/pin', 'person', { device: 'd1', which: 'household', pin: '246810' });
    await h.ask('PUT', '/api/config', 'person', { revision: 0, config: { version: 1, entities: { 'switch.nursery_privacy_mode': { commands: true }, 'light.lamp': { ignoreOffline: true } } } });
    const live = await h.stream('tablet');
    const guest = async (when) => {
      assert.deepEqual(keys(await h.ask('GET', '/api/ha/states', 'tablet')), VISIBLE, when);
      for (const path of ['/api/ha/registry', '/api/config']) {
        const { text } = await h.ask('GET', path, 'tablet');
        assert.deepEqual(named(text, PRIVATE), [], `${when}: ${path}`);
        assert.ok(text.includes('light.lamp'), path);
      }
      assert.doesNotMatch((await h.ask('GET', '/api/ha/registry', 'tablet')).text, /device (alarm|lock)/, 'nor the names of devices that only have those');
      live.text = '';
      h.change({ set: { 'binary_sensor.nursery_person': { s: 'on', a: {}, lc: 2 }, 'light.lamp': { s: 'on', a: {}, lc: 2 } }, remove: ['lock.front'] });
      await settle();
      assert.deepEqual(named(live.text, PRIVATE), [], `${when}: the stream`);
      assert.match(live.text, /light\.lamp/);
    };
    await settle();
    assert.deepEqual(named(live.text, PRIVATE), []);
    await guest('locked');
    await h.ask('POST', '/api/lock', 'tablet', { action: 'unlock', method: 'hold' });
    await guest('unlocked, without the PIN');

    live.text = '';
    assert.equal((await h.ask('POST', '/api/lock', 'tablet', { action: 'household', pin: '246810' })).status, 200);
    await settle();
    assert.deepEqual(keys(await h.ask('GET', '/api/ha/states', 'tablet')), ALL);
    assert.deepEqual(named(live.text, PRIVATE), PRIVATE, 'the stream sends them once the window opens');
    h.later(HOUSEHOLD_IDLE_MS + 1000);
    await guest('after the window closed');
    assert.deepEqual(keys(await h.ask('GET', '/api/ha/states', 'person')), ALL, 'a person always sees everything');
  } finally {
    h.close();
  }
});

test('a camera made visible to guests takes its own parts along, and nothing else', async () => {
  const h = await house();
  try {
    await h.ask('PUT', '/api/config', 'person', { revision: 0, config: { version: 1, entities: { 'camera.nursery': { guest: true } } } });
    const seen = keys(await h.ask('GET', '/api/ha/states', 'tablet'));
    assert.deepEqual(seen, [...VISIBLE, ...CAMERA_PARTS].sort());
  } finally {
    h.close();
  }
});

test('a tablet learns of a script only when a person made a button of it', async () => {
  const h = await house();
  try {
    const save = (revision, entities) => h.ask('PUT', '/api/config', 'person', { revision, config: { version: 1, entities } });
    await save(0, { 'script.cinema': { commands: true }, 'script.report': { ignoreOffline: true, guest: true } });
    assert.deepEqual(keys(await h.ask('GET', '/api/ha/states', 'tablet')), [...VISIBLE, 'script.cinema'].sort());
    for (const path of ['/api/ha/registry', '/api/config']) assert.deepEqual(named((await h.ask('GET', path, 'tablet')).text, PRIVATE), ['script.cinema'], path);
    await save(1, { 'script.cinema': { commands: false } });
    assert.deepEqual(keys(await h.ask('GET', '/api/ha/states', 'tablet')), VISIBLE);
  } finally {
    h.close();
  }
});

test('a room does not tell a tablet which private entities a person put in it, left out or gave a place', async () => {
  const h = await house();
  try {
    const rooms = {
      room_a: { label: 'A', areas: ['a'], include: ['camera.nursery', 'light.lamp', 'script.report'], exclude: ['lock.front', 'light.other'], lamps: { 'light.nursery_indicator': [0, 0], 'light.lamp': [0.5, 1] } },
      room_b: { label: 'B', areas: [], include: ['light.other'], exclude: [] },
    };
    const config = { version: 1, floors: [], rooms };
    assert.equal((await h.ask('PUT', '/api/config', 'person', { revision: 0, config })).status, 200);
    const seen = await h.ask('GET', '/api/config', 'tablet');
    assert.deepEqual(named(seen.text, PRIVATE), []);
    assert.deepEqual(seen.body.config.rooms, { room_a: { label: 'A', areas: ['a'], include: ['light.lamp'], exclude: ['light.other'], lamps: { 'light.lamp': [0.5, 1] } }, room_b: rooms.room_b });
    assert.equal(seen.body.view, 'guest');
    assert.deepEqual((await h.ask('GET', '/api/config', 'person')).body.config, config, 'a person gets all of it');
  } finally {
    h.close();
  }
});

test('what the days cost reaches a tablet only for entities it gets the state of', async () => {
  const h = await house();
  try {
    const days = async (caller) => Object.keys((await h.ask('GET', '/api/ha/costs?span=day', caller)).body.days).sort();
    assert.deepEqual(await days('tablet'), [...VISIBLE].sort());
    assert.deepEqual(await days('person'), [...ALL].sort());
  } finally {
    h.close();
  }
});

test('what a tablet may not see it cannot switch either', async () => {
  const h = await house();
  try {
    await h.ask('POST', '/api/lock', 'tablet', { action: 'unlock', method: 'hold' });
    const tap = (caller, entity) => h.ask('POST', '/api/command', caller, { command: 'light.turn_off', entity });
    const refused = await tap('tablet', 'light.nursery_indicator');
    assert.deepEqual([refused.status, refused.body.error], [409, 'unknown entity']);
    assert.deepEqual(h.calls, []);
    assert.equal((await tap('tablet', 'light.lamp')).status, 200);
    assert.equal((await tap('person', 'light.nursery_indicator')).status, 200);
    assert.deepEqual(h.calls, ['light.turn_off light.lamp', 'light.turn_off light.nursery_indicator']);
  } finally {
    h.close();
  }
});

test('commands limited to a lamp and a speaker refuse everything else, for a person too', async () => {
  const h = await house({ only: openedEntities('light.lamp, media_player.speaker') });
  try {
    const send = (body) => h.ask('POST', '/api/command', 'person', body);
    for (const body of [{ command: 'light.turn_on', entity: 'light.other' }, { command: 'light.all_off' }, { command: 'switch.turn_on', entity: 'switch.nursery_privacy_mode' }]) {
      const res = await send(body);
      assert.deepEqual([res.status, res.body.error], [403, 'entity not opened for commands yet'], body.command);
    }
    assert.deepEqual(h.calls, []);
    assert.equal((await send({ command: 'light.turn_on', entity: 'light.lamp' })).status, 200);
    assert.equal((await send({ command: 'media_player.media_play', entity: 'media_player.speaker' })).status, 200);
    assert.deepEqual(h.calls, ['light.turn_on light.lamp', 'media_player.media_play media_player.speaker']);
  } finally {
    h.close();
  }
});

test('the limit fails closed: nothing, or anything malformed, opens no entity', () => {
  assert.equal(openedEntities('*'), null, 'every one, only when asked for');
  assert.deepEqual([...openedEntities(' light.a , media_player.b ')], ['light.a', 'media_player.b']);
  for (const text of [undefined, '', ' , ', 'light', '*, light.a', 'light.a; light.b', 'Light.A', 'light.*', 'all', 'true']) assert.equal(openedEntities(text).size, 0, String(text));
});
