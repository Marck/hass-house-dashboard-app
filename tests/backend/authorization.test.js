import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { createConfigStore } from '../../app/backend/config-store.js';
import { jsonFile } from '../../app/backend/devices.js';
import { createCommands } from '../../app/backend/commands.js';

// The authorization matrix (plan 7.4): every API route against every kind of
// caller. Sessions themselves (forged, expired, removed devices, pairing) are
// tested in auth.test.js; here a caller is what the session check returns.
const CALLERS = {
  none: null,
  device: { kind: 'device', name: 'tablet', id: 'd1' },
  person: { kind: 'person', name: 'P', sub: 'p', signedIn: Date.now() - 3 * 24 * 3600_000 },
};
const ha = {
  status: () => ({ state: 'connected' }), registry: () => ({ floors: [], areas: [], devices: 0, entities: [{ id: 'camera.c', domain: 'camera' }] }),
  states: () => ({ 'light.x': { s: 'on', a: {}, lc: 1 } }), arriving: () => true, onChange: () => () => {}, network: () => ({ unifi: null, zigbee: null, speedtest: null }),
  personPicture: (id) => (id === 'person.p' ? '/local/p.png' : null),
  calendars: () => [{ id: 'calendar.family', name: 'Family' }],
  guestRegistry: () => ({ floors: [], areas: [], devices: 0, entities: [] }),
  forecast: () => ({ hours: [], days: [] }), helpers: () => [{ id: 'input_select.a', name: 'A' }],
};
const calendars = { week: async (ids, monday) => ({ week: monday.toISOString().slice(0, 10), events: [], unavailable: [] }) };
const thisMonday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const avatars = { get: async () => ({ type: 'image/png', body: Buffer.from([1]), etag: '"e"' }) };
const covers = avatars;
const cameras = { get: async () => ({ type: 'image/jpeg', body: Buffer.from([1]) }) };

// Every route the backend answers under /api, with what each caller gets.
const MATRIX = [
  ['GET', '/api/info', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/me', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/registry', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/states', { none: 401, device: 200, person: 200 }],
  // Private data: a tablet needs its household window (step 10), tested below.
  ['GET', '/api/ha/network', { none: 401, device: 403, person: 200 }],
  ['GET', '/api/ha/avatar/person.p', { none: 401, device: 403, person: 200 }],
  ['GET', '/api/ha/camera/camera.c', { none: 401, device: 403, person: 200 }],
  ['GET', '/api/ha/cover/media_player.x', { none: 401, device: 200, person: 200 }], // as the title of the song, in the states
  ['GET', '/api/ha/calendars', { none: 401, device: 403, person: 200 }],
  ['GET', `/api/ha/calendar?week=${thisMonday()}`, { none: 401, device: 403, person: 200 }],
  ['POST', '/api/ha/calendar', { none: 401, device: 405, person: 405 }],
  ['GET', '/api/ha/forecast', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/costs?span=day', { none: 401, device: 200, person: 200 }], // what the costs card shows every device already
  ['GET', '/api/ha/history?id=sensor.x', { none: 401, device: 200, person: 200 }], // only sensors in the states this caller gets
  ['GET', '/api/ha/helpers', { none: 401, device: 403, person: 200 }], // only for the household's settings
  ['GET', '/api/ha/waste', { none: 401, device: 200, person: 200 }], // the one calendar that is not private
  ['GET', '/api/config', { none: 401, device: 200, person: 200 }],
  ['PUT', '/api/config', { none: 401, device: 403, person: 200 }],
  ['GET', '/api/config/history', { none: 401, device: 403, person: 200 }], // as private as the settings themselves
  ['POST', '/api/config/history', { none: 401, device: 403, person: 404 }, { revision: 1, current: 0 }],
  ['POST', '/api/ha/states', { none: 401, device: 405, person: 405 }],
  ['DELETE', '/api/config', { none: 401, device: 405, person: 405 }],
  ['GET', '/api/not-a-route', { none: 401, device: 404, person: 404 }],
  // Step 10 with commands off (the chart's default). This person signed in days ago: no recent sign-in.
  ['POST', '/api/command', { none: 401, device: 503, person: 503 }, { command: 'light.turn_on', entity: 'light.x' }],
  ['POST', '/api/lock', { none: 401, device: 200, person: 400 }, { action: 'unlock', method: 'hold' }],
  ['PUT', '/api/tablet/rights', { none: 401, device: 403, person: 403 }, { device: 'd1', rights: { lights: true } }],
  ['PUT', '/api/tablet/rooms', { none: 401, device: 403, person: 403 }, { device: 'd1', rooms: ['room_01'] }],
  ['PUT', '/api/tablet/pin', { none: 401, device: 403, person: 403 }, { device: 'd1', which: 'household', pin: '123456' }],
  ['PUT', '/api/tablet/lock', { none: 401, device: 403, person: 403 }, { device: 'd1', lock: { idle: 5 } }],
  ['GET', '/api/tablet', { none: 401, device: 200, person: 200 }],
  ['POST', '/api/commands/stop', { none: 401, device: 403, person: 200 }, {}],
  ['POST', '/api/commands/resume', { none: 401, device: 403, person: 403 }, {}],
  ['GET', '/api/command', { none: 401, device: 404, person: 404 }],
];

test('authorization matrix: every API route, every caller', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'authz-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const auth = {
    handle: async () => false, handleApi: async () => false, foreign: () => false,
    session: (req) => CALLERS[req.headers['x-caller']] || null,
  };
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, history: { read: async () => ({ step: 1, series: {} }) }, energy: { snapshot: () => null }, costHistory: { read: async () => ({ days: {} }) }, avatars, covers, cameras, calendars, configStore, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = (method, path, caller, body) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { 'x-caller': caller, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
    req.end(body);
  });
  try {
    let revision = 0;
    const mismatches = [];
    for (const [method, path, expected, json] of MATRIX) {
      for (const caller of Object.keys(CALLERS)) {
        const body = json ? JSON.stringify(json) : (method === 'PUT' ? JSON.stringify({ revision, config: { version: 1, floors: [] } }) : undefined);
        const status = await call(method, path, caller, body);
        if (method === 'PUT' && status === 200) revision += 1;
        if (status !== expected[caller]) mismatches.push(`${method} ${path} as ${caller}: ${status}, expected ${expected[caller]}`);
      }
    }
    assert.deepEqual(mismatches, []);
    // The live stream: refused without a session, open for a device and a person.
    for (const [caller, want] of [['none', 401], ['device', 200], ['person', 200]]) {
      const status = await new Promise((done) => {
        const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream', headers: { 'x-caller': caller } }, (res) => { done(res.statusCode); req.destroy(); });
        req.on('error', () => {});
        req.end();
      });
      assert.equal(status, want, `stream as ${caller}`);
    }
    assert.equal(await call('GET', '/healthz', 'none'), 200, 'health stays open');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const PRIVATE = ['/api/ha/network', '/api/ha/avatar/person.p', '/api/ha/calendars', `/api/ha/calendar?week=${thisMonday()}`];

// Step 10 (owner, 2026-12-18): private data waits for the household PIN on a tablet,
// in every response and in the stream; a person sets the PIN with a recent sign-in.
test('private data for a tablet: absent until the household PIN, then sent, and gone again when locked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'authz-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const callers = { ...CALLERS, fresh: { kind: 'person', name: 'P', sub: 'p', signedIn: Date.now() } };
  const auth = { handle: async () => false, handleApi: async () => false, foreign: (req) => Boolean(req.headers.origin), session: (req) => callers[req.headers['x-caller']] || null };
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const STATES = { 'light.x': { s: 'on', a: {}, lc: 1 }, 'person.p': { s: 'home', a: { friendly_name: 'P' }, lc: 1 }, 'sensor.ap_uptime': { s: '1', a: {}, lc: 1 } };
  const registry = {
    floors: [], areas: [], devices: 2, deviceNames: { dl: 'Lamp', dp: 'Phone' },
    entities: [{ id: 'light.x', device: 'dl' }, { id: 'person.p' }, { id: 'sensor.ap_uptime', device: 'dp' }],
  };
  const privateIds = new Set(['person.p', 'sensor.ap_uptime']);
  const live = {
    ...ha, states: () => STATES, registry: () => registry, privateIds: () => privateIds,
    guestRegistry: () => ({ ...registry, deviceNames: { dl: 'Lamp' }, entities: [registry.entities[0]] }),
  };
  const commands = createCommands({ ha: live, store: jsonFile(join(dir, 'commands.json')), enabled: false, devices: () => [{ id: 'd1' }] });
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha: live, avatars, calendars, configStore, commands, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = (method, path, caller, json, headers = {}) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { 'x-caller': caller, ...headers } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode, body }));
    });
    req.end(json ? JSON.stringify(json) : undefined);
  });
  // The stream: the first "states" event, and the next one after the window changes.
  const events = [];
  const streamReq = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream', headers: { 'x-caller': 'device' } }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (c) => { events.push(...c.split('\n\n').filter((e) => e.startsWith('event: states'))); });
  });
  streamReq.on('error', () => {});
  streamReq.end();
  const until = async (n) => { for (let i = 0; i < 100 && events.length < n; i += 1) await new Promise((r) => setTimeout(r, 10)); };
  const privateGone = async () => {
    for (const path of PRIVATE) assert.equal((await call('GET', path, 'device')).status, 403, `${path} as a tablet`);
    const states = (await call('GET', '/api/ha/states', 'device')).body;
    assert.ok(!states.includes('person.p') && !states.includes('ap_uptime') && states.includes('light.x'), 'states without people or network');
    const reg = (await call('GET', '/api/ha/registry', 'device')).body;
    assert.ok(!reg.includes('person.p') && !reg.includes('Phone') && reg.includes('Lamp'), 'registry without people or their devices');
  };
  try {
    await privateGone();
    for (const path of PRIVATE) assert.equal((await call('GET', path, 'person')).status, 200, `${path} as a person`);
    await until(1);
    assert.ok(!events[0].includes('person.p') && events[0].includes('light.x'), 'the stream starts without private states');
    assert.equal((await call('PUT', '/api/tablet/pin', 'person', { device: 'd1', which: 'household', pin: '246802' })).status, 403, 'a sign-in days ago is not recent');
    assert.equal((await call('PUT', '/api/tablet/pin', 'fresh', { device: 'd1', which: 'household', pin: '246802' }, { origin: 'https://elsewhere.example' })).status, 403, 'cross-site');
    assert.equal((await call('PUT', '/api/tablet/pin', 'fresh', { device: 'd1', which: 'household', pin: '246802' })).status, 200);
    assert.equal((await call('POST', '/api/lock', 'device', { action: 'unlock', method: 'hold' })).status, 200);
    await privateGone();
    assert.equal((await call('POST', '/api/lock', 'device', { action: 'household', pin: '246802' })).status, 200);
    for (const path of PRIVATE) assert.equal((await call('GET', path, 'device')).status, 200, `${path} with the household window`);
    assert.ok((await call('GET', '/api/ha/states', 'device')).body.includes('person.p'));
    await until(2);
    assert.ok(events[1] && events[1].includes('person.p'), 'the stream sends the private states when the window opens');
    assert.equal((await call('POST', '/api/lock', 'fresh', { action: 'lock', device: 'd1' })).status, 200, 'a person locks it elsewhere');
    await until(3);
    assert.ok(events[2] && !events[2].includes('person.p'), 'and takes them back when it closes');
    await privateGone();
    const view = (await call('GET', '/api/tablet', 'device')).body;
    assert.ok(!/246802|salt|hash|failed/.test(view), 'no PIN data');
  } finally {
    streamReq.destroy();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no API route escapes the matrix: every route in the backend is listed', () => {
  const src = ['app.js', 'config-store.js'].map((f) => readFileSync(new URL(`../../app/backend/${f}`, import.meta.url), 'utf8')).join('\n');
  const routes = new Set([...src.matchAll(/pathname(?:\s*===|\s*!==)\s*'(\/api[^']*)'/g), ...src.matchAll(/'(?:GET|POST|PUT|DELETE) (\/api[^']*)'/g)].map((m) => m[1]));
  const prefixes = [...src.matchAll(/pathname\.startsWith\('(\/api\/[^']+)'\)/g)].map((m) => m[1]);
  const listed = new Set(MATRIX.map(([, path]) => path.split('?')[0]).concat('/api/ha/stream', '/api/ha/energy'));
  const missing = [...routes].filter((r) => !listed.has(r)).concat(prefixes.filter((p) => ![...listed].some((l) => l.startsWith(p))));
  assert.deepEqual(missing, [], 'add the route to MATRIX in this test (energy and devices are covered in their own tests)');
});
