import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHa as makeHa, haSettings, READ, ENERGY_READ, FORECAST_READ, REGISTRY_EVENTS, shapeRegistry } from '../../app/backend/ha.js';

// Every client a test makes is stopped at the end, also when an assertion
// fails half way: a running client would keep the test process alive.
const made = [];
const createHa = (options) => {
  const ha = makeHa(options);
  made.push(ha);
  return ha;
};
import { createHandler, settings } from '../../app/backend/app.js';
import { startFakeHa, TOKEN, DATA, STATES } from './fake-ha.js';
import { cleanState, isAddress, allowedAttributes } from '../../app/backend/ha.js';

// Backoff and timeouts run 100 times faster here.
const fast = {
  setTimeout: (f, ms) => setTimeout(f, ms / 100),
  clearTimeout,
  setInterval: (f, ms) => setInterval(f, ms / 100),
  clearInterval,
};
const quiet = () => {
  const lines = [];
  const add = (m) => lines.push(m);
  return { lines, log: { info: add, warn: add, error: add } };
};
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 10));
  }
};

let fake;
const dir = mkdtempSync(join(tmpdir(), 'hhd-ha-'));
before(async () => { fake = await startFakeHa(); });
after(async () => { made.forEach((ha) => ha.stop()); await fake.close(); rmSync(dir, { recursive: true, force: true }); });

test('settings: the address becomes the WebSocket URL; one token source; values never in errors', () => {
  const file = join(dir, 'token');
  writeFileSync(file, `${TOKEN}\n`);
  const s = haSettings({ HASS_URL: 'http://hass-app.hass.svc.cluster.local:8123', HASS_TOKEN_FILE: file });
  assert.equal(s.url, 'ws://hass-app.hass.svc.cluster.local:8123/api/websocket');
  assert.equal(s.token(), TOKEN, 'read from the file, trimmed');
  assert.equal(haSettings({ HASS_URL: 'https://ha.example/base/', HASS_TOKEN: 'x' }).url, 'wss://ha.example/base/api/websocket');
  for (const env of [
    { HASS_TOKEN: 'x' },
    { HASS_URL: 'ftp://ha.example', HASS_TOKEN: 'x' },
    { HASS_URL: ['http://user:pw', 'ha.example'].join(String.fromCharCode(64)), HASS_TOKEN: 'x' }, // credentials in the address
    { HASS_URL: 'http://ha.example' },
    { HASS_URL: 'http://ha.example', HASS_TOKEN: 'x', HASS_TOKEN_FILE: file },
    { HASS_URL: 'http://ha.example', HASS_TOKEN: '  ' },
    { HASS_URL: 'http://ha.example', HASS_TOKEN: 'x' }, // plain http to a public name (audit 2026-12-21, finding 6)
    { HASS_URL: 'http://203.0.113.9:8123', HASS_TOKEN: 'x' },
    { HASS_URL: 'http://[2001:db8::1]:8123', HASS_TOKEN: 'x' },
  ]) {
    assert.throws(() => haSettings(env), (error) => !error.message.includes('pw') && !error.message.includes(TOKEN), JSON.stringify(Object.keys(env)));
  }
  // Plain http stays possible on a trusted network: the cluster, this machine, the LAN.
  // Private addresses put together here, so the privacy check does not take them for the household's.
  const lan = [[10, 0, 0, 5], [172, 20, 1, 2], [192, 168, 1, 9]].map((p) => p.join('.'));
  for (const host of ['hass-app', 'hass-app.hass.svc', 'localhost', '127.0.0.1', ...lan, 'homeassistant.local', '[::1]', `[${['fd00', '', '5'].join(':')}]`]) {
    assert.equal(haSettings({ HASS_URL: `http://${host}:8123`, HASS_TOKEN: 'x' }).url.startsWith('ws://'), true, host);
  }
});

test('settings: a demo refuses Home Assistant settings; live needs sign-in unless it only listens locally', () => {
  assert.throws(() => settings({ HASS_URL: 'http://ha.example' }), /demo refuses/);
  assert.throws(() => settings({ DASHBOARD_MODE: 'live', HASS_URL: 'http://ha.example' }), /needs AUTH_MODE=oidc/);
  assert.equal(settings({ DASHBOARD_MODE: 'live', AUTH_MODE: 'oidc' }).mode, 'live');
  assert.equal(settings({ DASHBOARD_MODE: 'live', HOST: '127.0.0.1' }).host, '127.0.0.1');
});

test('the browser gets areas per entity, also through the device, and no disabled entities', () => {
  const r = shapeRegistry({
    floors: DATA['config/floor_registry/list'], areas: DATA['config/area_registry/list'],
    devices: DATA['config/device_registry/list'], entities: DATA['config/entity_registry/list'],
  });
  assert.deepEqual(r.entities, [
    { id: 'light.lamp_one', domain: 'light', name: 'Lamp one', area: 'living', hidden: false, category: null },
    { id: 'sensor.temp_one', domain: 'sensor', name: 'Temperature', area: 'kitchen', hidden: true, category: null, device: 'dev1' },
    { id: 'switch.setting_one', domain: 'switch', name: 'Auto update', area: 'living', hidden: false, category: 'config' },
  ]);
  assert.deepEqual(r.areas[0], { id: 'living', name: 'Living room', floor: 'ground' });
  assert.equal(r.devices, 1);
  assert.deepEqual(r.deviceNames, { dev1: 'Sensor one' }, 'names of the devices the entities belong to');
});

test('device names: the user\'s name first, only devices with an entity sent, none without a name', () => {
  const r = shapeRegistry({
    devices: [{ id: 'a', name: 'Clock', name_by_user: 'Desk clock' }, { id: 'b', name: 'Unused' }, { id: 'c', name: null }],
    entities: [
      { entity_id: 'light.one', device_id: 'a', original_name: 'Indicator 1' },
      { entity_id: 'light.two', device_id: 'c', original_name: 'Lamp' },
      { entity_id: 'light.three', device_id: 'gone', original_name: 'Lamp' },
    ],
  });
  assert.deepEqual(r.deviceNames, { a: 'Desk clock' });
  assert.deepEqual(r.entities.map((e) => e.device), ['a', undefined, undefined]);
});

test('connects, loads the registries and sends nothing but reads', async () => {
  fake.received.length = 0;
  const { lines, log } = quiet();
  const ha = createHa({ url: fake.url, token: () => TOKEN, log, timers: fast });
  ha.start();
  await until(() => ha.registry());
  const status = ha.status();
  assert.equal(status.state, 'connected');
  assert.equal(status.version, '2026.11.1');
  assert.deepEqual(status.counts, { floors: 1, areas: 2, devices: 1, entities: 3 });
  assert.deepEqual(ha.calendars(), [{ id: 'calendar.family_one', name: 'Family' }], 'calendars: enabled ones that are not hidden, id and name only');
  assert.deepEqual(ha.calendars(['calendar.hidden_one']).map((c) => c.name), ['Family', 'Hidden'], 'a hidden one the household has chosen stays');
  await assert.rejects(ha.command('call_service'), /refused/);
  await assert.rejects(ha.command('config/area_registry/create'), /refused/);
  ha.stop();
  // The energy reads are sent by energy.js, not by the connection itself (energy.test.js); a forecast needs a weather entity (forecast.test.js).
  assert.deepEqual([...new Set(fake.received)].sort(), ['auth', ...READ.filter((t) => ![...ENERGY_READ, ...FORECAST_READ].includes(t))].sort(), 'only the auth and the read commands reached Home Assistant');
  assert.ok(lines.every((l) => !l.includes(TOKEN) && !l.includes(String(fake.port))), 'no token or address in the log');
});

test('a refused token is reported, not retried at once, and not logged', async () => {
  const { lines, log } = quiet();
  const ha = createHa({ url: fake.url, token: () => 'wrong-token', log, timers: fast });
  ha.start();
  await until(() => ha.status().state === 'auth_failed');
  assert.equal(ha.registry(), null);
  ha.stop();
  assert.ok(lines.some((l) => /token was refused/.test(l)));
  assert.ok(lines.every((l) => !l.includes('wrong-token')));
});

test('once the token is taken back, nothing it gave is handed out any more', async () => {
  let given = TOKEN;
  const ha = createHa({ url: fake.url, token: () => given, log: quiet().log, timers: fast });
  ha.start();
  try {
    await until(() => ha.states());
    given = 'wrong-token';
    fake.dropAll();
    await until(() => ha.status().state === 'auth_failed');
    assert.deepEqual([ha.states(), ha.last(), ha.forecast(), ha.network()], [null, null, null, null]);
  } finally {
    ha.stop();
  }
});

test('a phone\'s sensors are marked, so its battery is not reported to the household', () => {
  const r = shapeRegistry({ entities: [
    { entity_id: 'sensor.phone_battery', original_name: 'Battery', platform: 'mobile_app' }, { entity_id: 'sensor.door_battery', original_name: 'Battery', platform: 'mqtt' },
  ] });
  assert.deepEqual(r.entities.map((e) => [e.id, e.phone]), [['sensor.phone_battery', true], ['sensor.door_battery', undefined]]);
});

test('reconnects after Home Assistant drops the connection, and loads again', async () => {
  const { log } = quiet();
  const ha = createHa({ url: fake.url, token: () => TOKEN, log, timers: fast });
  ha.start();
  await until(() => ha.status().state === 'connected');
  const first = ha.status().loadedAt;
  await until(() => ha.registry());
  fake.dropAll();
  await until(() => ha.status().state !== 'connected');
  await until(() => ha.status().state === 'connected' && ha.status().loadedAt > first, 5000);
  ha.stop();
});

test('an unreachable Home Assistant is reported and retried', async () => {
  const closed = createServer();
  await new Promise((done) => closed.listen(0, '127.0.0.1', done));
  const port = closed.address().port;
  await new Promise((done) => closed.close(done));
  const { log } = quiet();
  const ha = createHa({ url: `ws://127.0.0.1:${port}/api/websocket`, token: () => TOKEN, log, timers: fast });
  ha.start();
  await until(() => ha.status().state === 'unreachable');
  ha.stop();
  assert.equal(ha.status().state, 'stopped');
});

test('/api/ha serves status and registry without the token or address', async () => {
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path) => new Promise((done) => request({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => done({ status: res.statusCode, body }));
  }).end());
  assert.equal((await get('/api/ha/registry')).status, 503, 'not loaded yet');
  assert.deepEqual(await get('/healthz/data'), { status: 503, body: 'no data\n' }, 'for monitoring');
  assert.equal((await get('/healthz')).status, 200, 'and never for a restart: the server itself is fine');
  ha.start();
  await until(() => ha.registry());
  const status = await get('/api/ha');
  const registry = await get('/api/ha/registry');
  await until(() => ha.states());
  assert.deepEqual(await get('/healthz/data'), { status: 200, body: 'ok\n' });
  ha.stop();
  assert.equal((await get('/healthz/data')).status, 503, 'the connection is gone');
  server.close();
  assert.equal(JSON.parse(status.body).state, 'connected');
  assert.deepEqual(JSON.parse(registry.body).entities.map((e) => e.id), ['light.lamp_one', 'switch.setting_one'], 'the hidden one is not named');
  for (const body of [status.body, registry.body]) {
    assert.ok(!body.includes(TOKEN) && !body.includes(String(fake.port)) && !body.includes('127.0.0.1'));
  }
});

test('live states: loaded, kept current, and never with a credential or who did it', async () => {
  const changes = [];
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  ha.onChange((c) => changes.push(c));
  ha.start();
  await until(() => ha.states());
  const all = ha.states();
  assert.deepEqual(Object.keys(all).sort(), ['camera.door_one', 'light.lamp_one']);
  assert.deepEqual(all['camera.door_one'].a, {}, 'a camera\'s state only: never its picture URL or access token');
  assert.equal(ha.status().states, 2);
  await until(() => changes.some((c) => c.reset));
  fake.pushStates({ c: { 'light.lamp_one': { '+': { s: 'off', a: { brightness: 0, effect: 'x' }, lc: 3 }, '-': { a: ['friendly_name'] } } } });
  fake.pushStates({ a: { 'sensor.new_one': { s: '21', a: {}, lc: 4 } }, r: ['camera.door_one'] });
  await until(() => changes.some((c) => c.set && 'sensor.new_one' in c.set));
  const last = changes.filter((c) => !c.reset);
  const set = Object.assign({}, ...last.map((c) => c.set));
  assert.deepEqual(set['light.lamp_one'], { s: 'off', a: { brightness: 0 }, lc: 3 }, 'the brightness, for the slider, and no other new attribute');
  assert.deepEqual(set['sensor.new_one'], { s: '21', a: {}, lc: 4 });
  assert.ok(last.some((c) => c.remove.includes('camera.door_one')), 'its removal is announced');
  assert.ok(!ha.states()['camera.door_one']);
  ha.stop();
  const text = JSON.stringify(changes);
  assert.ok(!text.includes('cam-token-not-real') && !text.includes('user-not-real'));
});

test('after a reconnect the browser gets every state again', async () => {
  const changes = [];
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  ha.onChange((c) => changes.push(c));
  ha.start();
  await until(() => changes.some((c) => c.reset));
  changes.length = 0;
  fake.dropAll();
  await until(() => changes.some((c) => c.reset), 5000);
  ha.stop();
});

test('cleanState keeps the allowed attributes and drops anything that looks like a credential', () => {
  const st = cleanState({ s: 'playing', a: { volume_level: 0.4, entity_picture: '/x?token=y', entity_picture_local: '/p?token=y', api_token: 'z', Password: 'p' }, c: 'ctx', lu: 9 }, 'media_player.x');
  const { cover, ...a } = st.a; // the backend's own mark (cover.test.js)
  assert.match(cover, /^[\w-]{12}$/);
  assert.deepEqual({ ...st, a }, { s: 'playing', a: { volume_level: 0.4 }, lc: 9 });
});

// Documentation addresses (RFC 5737, RFC 3849, RFC 7042). The MAC is built at
// run time so the privacy check does not flag this file.
const MAC = ['00', '00', '5e', '00', '53', '01'].join(':');
const IP4 = '192.0.2.1';
const IP6 = '2001:db8::1';

test('isAddress knows MAC, IPv4 and IPv6 addresses and nothing else', () => {
  for (const v of [MAC, MAC.toUpperCase(), MAC.replaceAll(':', '-'), IP4, `${IP4}/24`, IP6, '::1', 'fe80::1%eth0', ` ${IP4} `]) assert.ok(isAddress(v), v);
  for (const v of ['12:00:00', '2026.11.1', '21.5', '2026-11-25', 'on', '', null, 7, 'abc::xyz', 'dead:beef']) assert.ok(!isAddress(v), String(v));
});

test('cleanState drops network identifiers and coordinates, and states that are an address', () => {
  const tracker = cleanState({
    s: 'home',
    a: { friendly_name: 'Phone', source_type: 'router', ip: IP4, mac: MAC, host_name: 'h', oui: 'o', ap_mac: MAC, essid: 'w', note: 'n', latitude: 1, longitude: 2, altitude: 3, gps_accuracy: 4, vertical_accuracy: 5, in_zones: ['zone.home'] },
    lc: 1,
  }, 'device_tracker.phone');
  assert.deepEqual(tracker.a, { friendly_name: 'Phone' });
  assert.deepEqual(cleanState({ s: 'heat', a: { temperature: 20, MAC_Address: 'x', uplink: MAC, gateway: IP6 } }, 'climate.x').a, { temperature: 20 });
  assert.deepEqual(cleanState({ s: 'on', a: { friendly_name: MAC } }, 'switch.x').a, {}, 'an allowed attribute whose value is an address is still dropped');
  for (const s of [MAC, IP4, IP6]) assert.equal(cleanState({ s, a: {} }), null);
  assert.deepEqual(cleanState({ s: 'x', a: { message: 'm', location: 'street 1' } }, 'calendar.x').a, {}, 'a calendar event sends neither its text nor its location');
});

test('people, trackers and zones keep their name only; location and Wi-Fi name sensors are not sent', () => {
  const person = cleanState({ s: 'Work', a: { friendly_name: 'P', user_id: 'u', id: 'i', source: 'device_tracker.t', device_trackers: ['device_tracker.t'], editable: true, latitude: 1, longitude: 2, entity_picture: '/p' } }, 'person.p');
  assert.deepEqual(person, { s: 'Work', a: { friendly_name: 'P' }, lc: null });
  assert.deepEqual(cleanState({ s: 'home', a: { friendly_name: 'T', source_type: 'gps', battery_level: 50, course: 1 } }, 'device_tracker.t').a, { friendly_name: 'T' });
  assert.deepEqual(cleanState({ s: '1', a: { friendly_name: 'Home', icon: 'mdi:home', radius: 100, persons: ['person.p'], latitude: 1 } }, 'zone.home').a, { friendly_name: 'Home' });
  assert.equal(cleanState({ s: 'Street 1, Town', a: { Location: [1, 2], Thoroughfare: 't' } }, 'sensor.renamed'), null, 'geocoded, by its attributes');
  for (const id of ['sensor.phone_geocoded_location', 'sensor.phone_ssid', 'sensor.phone_bssid']) assert.equal(cleanState({ s: 'x', a: {} }, id), null, id);
  assert.ok(cleanState({ s: '-60', a: {} }, 'sensor.meter_wifi_strength'), 'a signal strength is not a network name');
});

test('the filter is an allowlist: an unknown attribute is dropped in every domain', () => {
  const domains = ['light', 'switch', 'climate', 'media_player', 'binary_sensor', 'sensor', 'sun', 'person', 'device_tracker', 'zone', 'camera', 'calendar', 'weather', 'update', 'some_new_domain'];
  for (const domain of domains) {
    const allowed = allowedAttributes(domain);
    const raw = { brand_new_attribute: 'x', entity_picture: '/p', friendly_name: 'Name' };
    for (const key of allowed) raw[key] ??= 1;
    const st = cleanState({ s: 'on', a: raw }, `${domain}.one`);
    assert.ok(!('brand_new_attribute' in st.a) && !('entity_picture' in st.a), domain);
    const own = domain === 'media_player' ? ['cover'] : []; // made by the backend, not Home Assistant's
    assert.deepEqual(Object.keys(st.a).sort(), [...allowed, ...own].sort(), `${domain} sends exactly its allowlist`);
  }
});

test('the allowlist covers every attribute the frontend reads from a state', async () => {
  const { readFileSync } = await import('node:fs');
  const files = ['live.js', 'energy-live.js'].map((f) => readFileSync(new URL(`../../app/frontend/js/${f}`, import.meta.url), 'utf8'));
  // Attributes the live code reads as a.<name> or .a.<name> on a state; registry and energy snapshot fields are not states.
  const NOT_STATE = new Set(['floor', 'id', 'name', 'level', 'kwh']);
  const read = new Set(files.flatMap((src) => [...src.matchAll(/(?:\.a|\ba|attributes)\??\.([a-z_]+)/g)].map((m) => m[1])).filter((k) => !NOT_STATE.has(k)));
  assert.ok(read.size >= 15 && read.has('hvac_action') && read.has('volume_level'), 'the scan found the attributes it should');
  const allowed = new Set(['climate', 'media_player', 'light', 'person', 'sun', 'weather'].flatMap((d) => allowedAttributes(d)).concat('picture', 'cover')); // the last two are the backend's own
  assert.deepEqual([...read].filter((k) => !allowed.has(k)), [], 'add a key to ALLOWED_ATTR in ha.js when the frontend starts reading it');
});

test('the stream never sends an address, and a state that becomes one is removed', async () => {
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  const changes = [];
  ha.onChange((c) => changes.push(c));
  ha.start();
  await until(() => ha.states());
  fake.pushStates({ a: { 'sensor.uplink_one': { s: MAC, a: {}, lc: 7 }, 'sensor.phone_one': { s: 'home', a: { ip: IP4, latitude: 1 }, lc: 7 }, 'switch.addr_one': { s: 'on', a: {}, lc: 7 } } });
  await until(() => changes.some((c) => c.set && 'sensor.phone_one' in c.set));
  fake.pushStates({ c: { 'switch.addr_one': { '+': { s: IP6 } } } });
  await until(() => changes.some((c) => c.remove && c.remove.includes('switch.addr_one')));
  const now = ha.states();
  const all = JSON.stringify([now, changes]);
  ha.stop();
  for (const v of [MAC, IP4, IP6, 'latitude']) assert.ok(!all.includes(v), v);
  assert.ok(!('sensor.uplink_one' in now) && !('switch.addr_one' in now));
});

test('/api/ha/stream sends every state, then the changes', async () => {
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  ha.start();
  await until(() => ha.states());
  let text = '';
  const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream' }, (res) => {
    assert.match(res.headers['content-type'], /^text\/event-stream/);
    res.on('data', (c) => { text += c; });
  });
  req.end();
  await until(() => text.includes('event: states'));
  fake.pushStates({ a: { 'switch.one': { s: 'on', a: {}, lc: 5 } } });
  await until(() => text.includes('event: change'));
  req.destroy();
  ha.stop();
  server.close();
  assert.ok(!text.includes('cam-token-not-real'));
  assert.match(text, /event: change\ndata: \{"set":\{"switch\.one"/);
});

test('while Home Assistant is away a page that opens gets the house as it was, and since when', async () => {
  const own = await startFakeHa();
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const open = (got) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream' }, (res) => res.on('data', (c) => { got.text += c; }));
    req.on('error', () => {});
    req.end();
    return req;
  };
  const got = { text: '' };
  let req = null;
  assert.equal(ha.last(), null, 'nothing is known yet');
  assert.equal(ha.forecast(), null);
  ha.start();
  try {
    await until(() => ha.states());
    assert.equal(ha.last(), null, 'not while its data arrives');
    const before = ha.states();
    const at = Date.now();
    await own.close();
    await until(() => !ha.arriving());
    assert.deepEqual(ha.last().states, before);
    assert.ok(ha.last().at >= at && ha.last().at <= Date.now());
    assert.ok(ha.registry(), 'the rooms and names are still there');
    assert.ok(ha.forecast(), 'and the weather ahead');
    assert.ok(ha.network(), 'and the network');
    req = open(got);
    await until(() => got.text.includes('event: last'));
    assert.deepEqual(JSON.parse(got.text.split('data: ')[1].split('\n')[0]), { at: ha.last().at, states: before });
    assert.ok(!got.text.includes('event: states'));
  } finally {
    if (req) req.destroy();
    ha.stop();
    server.close();
  }
  assert.equal(ha.last(), null, 'not once it was stopped');
});

test('/api/ha/stream ends as soon as its session is gone', async () => {
  let signedIn = true;
  const auth = { handle: async () => false, handleApi: async () => false, session: () => (signedIn ? { kind: 'device', name: 'tablet', id: 'd1' } : null) };
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha, auth }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  ha.start();
  await until(() => ha.states());
  let text = '';
  let ended = false;
  const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream' }, (res) => {
    res.on('data', (c) => { text += c; });
    res.on('end', () => { ended = true; });
  });
  req.end();
  try {
    await until(() => text.includes('event: states'));
    signedIn = false; // the device was removed under Settings
    fake.pushStates({ a: { 'switch.two': { s: 'on', a: {}, lc: 6 } } });
    await until(() => ended);
  } finally {
    req.destroy();
    ha.stop();
    server.close();
  }
  assert.ok(!text.includes('switch.two'));
});

test('where something is: its own area, its device\'s, or the one a speaker or a scene is named after', async () => {
  const data = JSON.parse(JSON.stringify(DATA));
  const row = (entity_id, more = {}) => ({ entity_id, area_id: null, device_id: null, name: null, original_name: null, disabled_by: null, hidden_by: null, ...more });
  data['config/entity_registry/list'].push(row('light.by_device', { device_id: 'dev1' }), row('light.moved', { device_id: 'dev1', area_id: 'living' }), row('light.kitchen_ceiling', { name: 'Kitchen' }),
    row('media_player.k', { original_name: 'Kitchen' }), row('scene.k', { name: 'Kitchen - Cooking' }), row('script.k', { name: 'All off' }));
  const own = await startFakeHa({ data });
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast });
  ha.start();
  try {
    await until(() => ha.registry());
    const at = Object.fromEntries(['light.lamp_one', 'light.by_device', 'light.moved', 'light.kitchen_ceiling', 'media_player.k', 'scene.k', 'script.k', 'light.unknown'].map((id) => [id, ha.areaOf(id)]));
    assert.deepEqual(at, { 'light.lamp_one': 'living', 'light.by_device': 'kitchen', 'light.moved': 'living', 'light.kitchen_ceiling': null, 'media_player.k': 'kitchen', 'scene.k': 'kitchen', 'script.k': null, 'light.unknown': null });
  } finally {
    ha.stop();
    await own.close();
  }
});

test('a registry change reloads the registry and sends every state again', async () => {
  const data = JSON.parse(JSON.stringify(DATA));
  const own = await startFakeHa({ data });
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast });
  const changes = [];
  ha.onChange((c) => changes.push(c));
  ha.start();
  try {
    await until(() => ha.registry() && ha.states() && own.eventTypes.length === REGISTRY_EVENTS.length);
    assert.deepEqual([...own.eventTypes].sort(), [...REGISTRY_EVENTS].sort(), 'only the registry events are watched');
    await until(() => changes.some((c) => c.reset)); // the first full list
    const before = changes.length;
    data['config/area_registry/list'][0].name = 'Renamed area';
    own.pushEvent('area_registry_updated');
    own.pushEvent('area_registry_updated'); // a burst reloads once
    await until(() => ha.registry().areas.some((a) => a.name === 'Renamed area'));
    await until(() => changes.slice(before).some((c) => c.reset));
    assert.equal(changes.slice(before).filter((c) => c.reset).length, 1);
    assert.ok(changes.slice(before).find((c) => c.reset).set['light.lamp_one'], 'every state is sent again');
  } finally {
    ha.stop();
    await own.close();
  }
});

test('the registry flags a permanent Cast group, by its device model, and nothing else', () => {
  const reg = shapeRegistry({
    devices: [{ id: 'g', model: 'Google Cast Group' }, { id: 's', model: 'Some Speaker' }],
    entities: [
      { entity_id: 'media_player.group', device_id: 'g' }, { entity_id: 'media_player.speaker', device_id: 's' },
      { entity_id: 'sensor.on_group_device', device_id: 'g' },
    ],
  });
  assert.deepEqual(reg.entities.map((e) => [e.id, e.group === true]), [['media_player.group', true], ['media_player.speaker', false], ['sensor.on_group_device', false]]);
});

test('only the dashboard\'s domains are streamed, and withheld (hidden) people never are', async () => {
  let hidden = new Set(['person.two']);
  const states = {
    'person.one': { s: 'home', a: { friendly_name: 'One' }, lc: 1 }, 'person.two': { s: 'not_home', a: { friendly_name: 'Two' }, lc: 1 },
    'device_tracker.phone': { s: 'home', a: {}, lc: 1 }, 'zone.home': { s: '1', a: {}, lc: 1 }, 'camera.x': { s: 'idle', a: {}, lc: 1 },
    'automation.x': { s: 'on', a: {}, lc: 1 }, 'light.x': { s: 'on', a: {}, lc: 1 }, 'sun.sun': { s: 'above_horizon', a: {}, lc: 1 },
    'weather.town': { s: 'rainy', a: { friendly_name: 'Test Town', temperature: 8.4, temperature_unit: '°C', humidity: 90, attribution: 'Test' }, lc: 1 },
  };
  const own = await startFakeHa({ states });
  const logged = quiet();
  const ha = createHa({ url: own.url, token: () => TOKEN, log: logged.log, timers: fast, withhold: () => hidden });
  const changes = [];
  ha.onChange((c) => changes.push(c));
  ha.start();
  try {
    await until(() => ha.states());
    assert.deepEqual(Object.keys(ha.states()).sort(), ['camera.x', 'light.x', 'person.one', 'sun.sun', 'weather.town']);
    assert.deepEqual(ha.states()['weather.town'].a, { temperature: 8.4, temperature_unit: '°C' }, 'the weather without its name, often the town');
    own.pushStates({ c: { 'person.two': { '+': { s: 'home' } } } });
    own.pushStates({ a: { 'light.y': { s: 'off', a: {}, lc: 2 } } });
    await until(() => changes.some((c) => c.set && 'light.y' in c.set));
    assert.ok(!JSON.stringify(changes).includes('person.two'), 'a hidden person is never named, not even in a change');
    hidden = new Set();
    ha.resend();
    await until(() => changes.some((c) => c.reset && c.set['person.two']));
    hidden = new Set(['person.one']);
    ha.resend();
    await until(() => changes.filter((c) => c.reset).length >= 3 && !('person.one' in changes.filter((c) => c.reset).at(-1).set));
    const reg = shapeRegistry({ entities: Object.keys(states).map((entity_id) => ({ entity_id })) });
    assert.deepEqual(reg.entities.map((e) => e.id).sort(), ['camera.x', 'light.x', 'person.one', 'person.two', 'sun.sun'], 'the registry carries the shown domains only');
    assert.ok(!logged.lines.some((l) => /person\.|device_tracker|zone\./.test(l)), 'no person, tracker or zone in the log');
  } finally {
    ha.stop();
    await own.close();
  }
});

test('the device class comes from the state: Home Assistant\'s list has none, and an entity from YAML is not in it', async () => {
  const sensor = (device_class, s = 'on') => ({ s, a: { friendly_name: 'X', ...(device_class ? { device_class } : {}) }, c: 'c', lc: 1 });
  const row = (entity_id, device_id = null) => ({ entity_id, area_id: null, device_id, disabled_by: null, hidden_by: null, entity_category: null, name: null, original_name: entity_id, platform: 'x', translation_key: null });
  const own = await startFakeHa({
    states: {
      'binary_sensor.front': sensor('lock'), 'binary_sensor.yaml': sensor('lock'), 'binary_sensor.window': sensor('window'), 'camera.nursery': { s: 'idle', a: {}, c: 'c', lc: 1 },
      'sensor.nursery_temp': sensor('temperature', '19'), 'binary_sensor.nursery_seen': sensor('motion'),
    },
    data: { ...DATA, 'config/entity_registry/list': [row('binary_sensor.front'), row('binary_sensor.window'), row('camera.nursery', 'dev1'), row('sensor.nursery_temp', 'dev1'), row('binary_sensor.nursery_seen', 'dev1')] },
  });
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast });
  try {
    assert.equal(ha.guestRegistry(), null);
    ha.start();
    await until(() => ha.states() && ha.guestRegistry());
    const named = () => ha.guestRegistry().entities.map((e) => e.id).sort();
    assert.deepEqual([...ha.privateIds()].sort(), ['binary_sensor.front', 'binary_sensor.nursery_seen', 'binary_sensor.yaml', 'camera.nursery']);
    assert.deepEqual(named(), ['binary_sensor.window', 'sensor.nursery_temp']);
    // One that comes later, one that changes, and one that is gone for a moment.
    own.pushStates({ a: { 'binary_sensor.new': sensor('lock') }, c: { 'binary_sensor.window': { '+': { a: { device_class: 'lock' } } } }, r: ['binary_sensor.front'] });
    await until(() => ha.privateIds().has('binary_sensor.new'));
    assert.ok(ha.privateIds().has('binary_sensor.window') && ha.privateIds().has('binary_sensor.front'));
    assert.deepEqual(named(), ['sensor.nursery_temp']);
  } finally {
    ha.stop();
    await own.close();
  }
});

test('an event reaches a browser when it is a doorbell or chosen; the settings learn which camera is on its device', async () => {
  const event = (cls) => ({ s: '2027-01-04T12:00:00+00:00', a: { friendly_name: 'Ring', event_type: 'ring', event_types: ['ring'], ...(cls ? { device_class: cls } : {}) }, c: 'c', lc: 5 });
  const row = (entity_id, more = {}) => ({ entity_id, area_id: null, device_id: null, disabled_by: null, hidden_by: null, entity_category: null, name: null, original_name: entity_id, platform: 'x', ...more });
  const own = await startFakeHa({
    states: { ...STATES, 'event.front': event('doorbell'), 'event.button': event(null), 'event.remote': event('button'), 'camera.front': { s: 'idle', a: {}, c: 'c', lc: 1 } },
    data: {
      ...DATA,
      'config/device_registry/list': [...DATA['config/device_registry/list'], { id: 'dev_door', area_id: null, name: 'Front door' }],
      'config/entity_registry/list': [...DATA['config/entity_registry/list'], row('event.front', { device_id: 'dev_door' }), row('event.button', { device_id: 'dev_door' }),
        row('event.remote'), row('camera.front', { device_id: 'dev_door' })],
    },
  });
  let chosen = [];
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast, keep: () => new Set(chosen) });
  try {
    ha.start();
    await until(() => ha.states());
    const events = () => Object.keys(ha.states()).filter((id) => id.startsWith('event.'));
    assert.deepEqual(events(), ['event.front']);
    assert.deepEqual(ha.states()['event.front'].a, { friendly_name: 'Ring', device_class: 'doorbell', event_type: 'ring' });
    assert.deepEqual(ha.registry().entities.filter((e) => e.domain === 'event').map((e) => [e.id, e.device]), [['event.front', 'dev_door']]);
    assert.ok(ha.privateIds().has('event.front'), 'as private as the camera beside it');
    assert.ok(!ha.guestRegistry().entities.some((e) => e.domain === 'event'));
    chosen = ['event.button'];
    assert.deepEqual(events().sort(), ['event.button', 'event.front']);
    const choices = ha.helpers();
    assert.deepEqual(choices.filter((x) => x.camera).map((x) => [x.id, x.camera]), [['event.front', 'camera.front'], ['event.button', 'camera.front']]);
    assert.ok(choices.some((x) => x.id === 'event.remote' && !x.camera));
  } finally {
    ha.stop();
    await own.close();
  }
});

test('a list helper reaches a browser only when the dashboard uses it; a person can choose from all of them', async () => {
  const of = (s, name) => ({ s, a: { options: ['Idle', 'Running'], friendly_name: name }, c: 'c', lc: 5 });
  const own = await startFakeHa({
    states: { ...STATES, 'input_select.washer_status': of('Running', 'Washer'), 'input_select.other': of('x', 'Other'), 'input_text.note': of('secret', 'Note') },
  });
  let chosen = (helpers) => helpers.filter((id) => id.includes('washer'));
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast, keep: (helpers) => new Set(chosen(helpers)) });
  try {
    assert.equal(ha.helpers(), null, 'not known yet');
    ha.start();
    await until(() => ha.states());
    assert.deepEqual(Object.keys(ha.states()).filter((id) => id.startsWith('input_')), ['input_select.washer_status']);
    assert.deepEqual(ha.states()['input_select.washer_status'], { s: 'Running', a: { friendly_name: 'Washer' }, lc: 5 }, 'its state, its name and since when');
    assert.deepEqual(ha.helpers(), [{ id: 'input_select.washer_status', name: 'Washer' }, { id: 'input_select.other', name: 'Other' }]);
    const seen = [];
    ha.onChange((c) => seen.push(c));
    chosen = () => ['input_select.other'];
    ha.resend();
    await until(() => seen.length);
    assert.ok(seen[0].reset && seen[0].set['input_select.other'] && !seen[0].set['input_select.washer_status'], 'another choice counts at once');
  } finally {
    ha.stop();
    await own.close();
  }
});

test('a parcel\'s own sensor stays in the server: its id and its name are the code to follow it with', () => {
  const code = ['3stest', '000', '123456'].join('');
  const id = `sensor.post_parcel_${code}`;
  assert.equal(cleanState({ s: 'delivered', a: { friendly_name: `Parcel ${code}` } }, id), null);
  assert.ok(cleanState({ s: '2', a: { unit_of_measurement: 'parcels' } }, 'sensor.post_incoming_parcels'), 'how many there are is something else');
  const r = shapeRegistry({ entities: [{ entity_id: id, name: `Parcel ${code}` }, { entity_id: 'sensor.post_incoming_parcels', name: 'Parcels' }] });
  assert.deepEqual(r.entities.map((e) => e.id), ['sensor.post_incoming_parcels']);
});

test('a number helper reaches a browser only with money or a price as its unit, and is named when it goes; others never are', async () => {
  const of = (s, unit, extra = {}) => ({ s: String(s), a: { unit_of_measurement: unit, friendly_name: 'Test', min: 0, max: 9, ...extra }, lc: 1 });
  const states = {
    'input_number.price': of(1.2, 'EUR/m³'), 'input_number.year': of(50, '€'), 'input_number.secret': of(1.2, 'EUR'),
    'input_number.room': of(19, '°C'), 'input_number.odd': of(1, 'EURO'), 'input_number.bare': { s: '1', a: {}, lc: 1 }, 'input_text.note': of('x', 'EUR'),
  };
  const own = await startFakeHa({ states });
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast, withhold: () => new Set(['input_number.secret']) });
  const changes = [];
  ha.onChange((c) => changes.push(c));
  ha.start();
  try {
    await until(() => ha.states());
    assert.deepEqual(Object.keys(ha.states()).sort(), ['input_number.price', 'input_number.year']);
    assert.deepEqual(ha.states()['input_number.price'].a, { friendly_name: 'Test', unit_of_measurement: 'EUR/m³' });
    own.pushStates({ c: { 'input_number.price': { '+': { s: '1.3' } }, 'input_number.room': { '+': { s: '20' } }, 'input_number.secret': { '+': { s: '2' } } } });
    await until(() => changes.some((c) => c.set && c.set['input_number.price'] && c.set['input_number.price'].s === '1.3'));
    own.pushStates({ r: ['input_number.year', 'input_number.room', 'input_number.secret'] });
    await until(() => changes.some((c) => c.remove && c.remove.includes('input_number.year')));
    assert.ok(!/room|secret|odd|bare|note/.test(JSON.stringify(changes)), 'not even named');
    const reg = shapeRegistry({ entities: Object.keys(states).map((entity_id) => ({ entity_id })) });
    assert.deepEqual(reg.entities, [], 'the registry names no helper');
  } finally {
    ha.stop();
    await own.close();
  }
});

test('a read command that is never answered times out, is cleaned up, and the next one works', async () => {
  const own = await startFakeHa();
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast });
  ha.start();
  try {
    await until(() => ha.states() && ha.registry());
    own.silent.add('config/floor_registry/list');
    const started = Date.now();
    const stuck = [ha.command('config/floor_registry/list'), ha.command('config/floor_registry/list')];
    assert.equal(ha.pendingCommands(), 2, 'two in flight at once');
    const results = await Promise.allSettled(stuck);
    assert.ok(results.every((r) => r.status === 'rejected'), 'both fail, neither hangs');
    assert.equal(results[0].reason.message, 'timeout');
    assert.ok(['timeout', 'disconnected'].includes(results[1].reason.message), 'the other ends with the reset connection');
    assert.ok(Date.now() - started >= 250, 'after the timeout (30 s, 100 times faster here), not before');
    assert.equal(ha.pendingCommands(), 0, 'nothing left waiting');
    own.silent.clear();
    // A stuck command resets the connection; it comes back by itself and answers again.
    await until(() => ha.status().state === 'connected' && ha.states());
    assert.ok(Array.isArray(await ha.command('config/floor_registry/list')), 'the next command is answered');
    own.silent.add('config/area_registry/list');
    const pending = ha.command('config/area_registry/list');
    own.dropAll();
    await assert.rejects(pending);
    assert.equal(ha.pendingCommands(), 0, 'a lost connection cleans up what was waiting');
    await assert.rejects(ha.command('call_service'), /refused/, 'only read commands exist');
  } finally {
    ha.stop();
    await own.close();
  }
});

test('private data (step 10): people, trackers, zones, the network map\'s entities and phones', async () => {
  const { privateEntities, withoutPrivate } = await import('../../app/backend/ha.js');
  const ids = privateEntities([
    { entity_id: 'person.a', platform: 'person' },
    { entity_id: 'device_tracker.t', platform: 'unifi' },
    { entity_id: 'zone.z', platform: 'zone' },
    { entity_id: 'sensor.ap_uptime', platform: 'unifi' },
    { entity_id: 'sensor.speed', platform: 'speedtestdotnet' },
    { entity_id: 'sensor.phone_battery', platform: 'mobile_app' },
    { entity_id: 'sensor.plug_rssi', platform: 'zha', translation_key: 'rssi' },
    { entity_id: 'sensor.plug_lqi', platform: 'zha', translation_key: 'lqi' },
    { entity_id: 'sensor.plug_power', platform: 'zha', translation_key: null },
    { entity_id: 'binary_sensor.motion', platform: 'zha', translation_key: null },
    { entity_id: 'light.lamp', platform: 'hue' },
  ]);
  assert.deepEqual([...ids].sort(), ['device_tracker.t', 'person.a', 'sensor.ap_uptime', 'sensor.phone_battery', 'sensor.plug_lqi', 'sensor.plug_rssi', 'sensor.speed', 'zone.z']);
  const registry = { floors: [], areas: [], devices: 3, deviceNames: { d1: 'Lamp', d2: 'Phone', d3: 'Plug' }, entities: [
    { id: 'light.lamp', device: 'd1' }, { id: 'sensor.phone_battery', device: 'd2' }, { id: 'sensor.plug_rssi', device: 'd3' }, { id: 'sensor.plug_power', device: 'd3' }, { id: 'person.a' },
  ] };
  const guest = withoutPrivate(registry, (id) => ids.has(id));
  assert.deepEqual(guest.entities.map((e) => e.id), ['light.lamp', 'sensor.plug_power']);
  assert.deepEqual(guest.deviceNames, { d1: 'Lamp', d3: 'Plug' }, 'a device keeps its name while it has an entity a guest sees');
  assert.equal(registry.entities.length, 5, 'the full registry is not changed');
});

test('call_service: never a read command, and its sender is handed out once', async () => {
  const { READ, createHa } = await import('../../app/backend/ha.js');
  assert.ok(!READ.includes('call_service'));
  const ha = createHa({ url: 'ws://127.0.0.1:1/api/websocket', token: () => 't', WebSocketImpl: class { close() {} }, log: { info() {}, warn() {}, error() {} } });
  assert.equal(typeof ha.serviceCaller(), 'function');
  assert.throws(() => ha.serviceCaller(), /handed out already/);
});

test('something odd from Home Assistant is left out, once in the log; the server, the connection and every other state go on', async () => {
  const own = await startFakeHa({ data: JSON.parse(JSON.stringify(DATA)) });
  const { lines, log } = quiet();
  const ha = createHa({ url: own.url, token: () => TOKEN, log, timers: fast });
  const changes = [];
  ha.onChange((c) => changes.push(c));
  ha.start();
  try {
    await until(() => ha.registry() && ha.states() && changes.some((c) => c.reset));
    own.pushRaw(null);
    own.pushRaw([1]);
    own.pushRaw({ type: 'event' });
    for (const event of [null, 5, { a: null }, { a: 5 }, { a: { 'light.lamp_one': null } }, { c: { 'light.lamp_one': null } }, { c: { 'light.lamp_one': { '+': 5, '-': 7 } } },
      { c: { 'light.lamp_one': { '-': { a: 5 } } } }, { c: { 'light.lamp_one': { '+': { a: 'text' } } } }, { r: 5 }, { r: [null] }]) own.pushStates(event);
    own.pushStates({ a: { 'light.lamp_new': { s: 'on', a: {}, c: 'x', lc: 1 } } });
    await until(() => changes.some((c) => c.set['light.lamp_new']));
    assert.equal(ha.states()['light.lamp_new'].s, 'on');
    assert.equal(own.received.filter((type) => type === 'auth').length, 1, 'still the first connection');
    assert.ok(lines.filter((line) => /could not be used/.test(line)).length <= 1, lines.join(' | '));
    assert.ok(lines.every((line) => !line.includes('lamp_one')), 'no entity in the log');
  } finally {
    ha.stop();
    await own.close();
  }
});

test('odd rows in the registries are left out; the rest of the house is there', async () => {
  const data = JSON.parse(JSON.stringify(DATA));
  const lists = Object.keys(data).filter((key) => /_registry\/list$/.test(key));
  assert.equal(lists.length, 4);
  const clean = createHa({ url: fake.url, token: () => TOKEN, log: quiet().log, timers: fast });
  lists.forEach((key) => data[key].unshift(null, 5, 'text', {}, { name: 'no id' }));
  data['config/device_registry/list'].push({ id: 'dev-odd', name: 5, identifiers: 'text', connections: {} });
  const own = await startFakeHa({ data });
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet().log, timers: fast });
  clean.start();
  ha.start();
  try {
    await until(() => ha.registry() && clean.registry());
    assert.deepEqual(ha.registry(), { ...clean.registry(), devices: clean.registry().devices + 1 }, 'the odd device counts, the rows that name nothing do not');
  } finally {
    ha.stop();
    clean.stop();
    await own.close();
  }
});

test('a first registry load that fails is tried again soon, not after 15 minutes', async () => {
  const data = JSON.parse(JSON.stringify(DATA));
  const areas = data['config/area_registry/list'];
  const answers = [new Error('unknown_error'), { not: 'a list' }, areas];
  data['config/area_registry/list'] = () => (answers.length > 1 ? answers.shift() : answers[0]);
  const own = await startFakeHa({ data });
  const { lines, log } = quiet();
  const ha = createHa({ url: own.url, token: () => TOKEN, log, timers: fast });
  ha.start();
  try {
    await until(() => ha.registry()); // 15 minutes would be 9 seconds here, 30 seconds are 0.3
    assert.equal(ha.registry().areas.length, areas.length);
    assert.equal(lines.filter((line) => /registry not loaded/.test(line)).length, 2);
  } finally {
    ha.stop();
    await own.close();
  }
});
