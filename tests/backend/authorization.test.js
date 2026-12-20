import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { createConfigStore } from '../../app/backend/config-store.js';
import { jsonFile } from '../../app/backend/devices.js';

// The authorization matrix (plan 7.4): every API route against every kind of
// caller. Sessions themselves (forged, expired, removed devices, pairing) are
// tested in auth.test.js; here a caller is what the session check returns.
const CALLERS = {
  none: null,
  device: { kind: 'device', name: 'tablet', id: 'd1' },
  person: { kind: 'person', name: 'P' },
};
const ha = {
  status: () => ({ state: 'connected' }), registry: () => ({ floors: [], areas: [], devices: 0, entities: [] }),
  states: () => ({ 'light.x': { s: 'on', a: {}, lc: 1 } }), onChange: () => () => {}, network: () => ({ unifi: null, zigbee: null, speedtest: null }),
  personPicture: (id) => (id === 'person.p' ? '/local/p.png' : null),
  calendars: () => [{ id: 'calendar.family', name: 'Family' }],
};
const calendars = { week: async (ids, monday) => ({ week: monday.toISOString().slice(0, 10), events: [], unavailable: [] }) };
const thisMonday = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const avatars = { get: async () => ({ type: 'image/png', body: Buffer.from([1]), etag: '"e"' }) };

// Every route the backend answers under /api, with what each caller gets.
const MATRIX = [
  ['GET', '/api/info', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/me', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/registry', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/states', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/network', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/avatar/person.p', { none: 401, device: 200, person: 200 }],
  ['GET', '/api/ha/calendars', { none: 401, device: 200, person: 200 }],
  ['GET', `/api/ha/calendar?week=${thisMonday()}`, { none: 401, device: 200, person: 200 }],
  ['POST', '/api/ha/calendar', { none: 401, device: 405, person: 405 }],
  ['GET', '/api/config', { none: 401, device: 200, person: 200 }],
  ['PUT', '/api/config', { none: 401, device: 403, person: 200 }],
  ['POST', '/api/ha/states', { none: 401, device: 405, person: 405 }],
  ['DELETE', '/api/config', { none: 401, device: 405, person: 405 }],
  ['GET', '/api/not-a-route', { none: 401, device: 404, person: 404 }],
];

test('authorization matrix: every API route, every caller', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'authz-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const auth = {
    handle: async () => false, handleApi: async () => false, foreign: () => false,
    session: (req) => CALLERS[req.headers['x-caller']] || null,
  };
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, avatars, calendars, configStore, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = (method, path, caller, body) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { 'x-caller': caller, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
    req.end(body);
  });
  try {
    let revision = 0;
    const mismatches = [];
    for (const [method, path, expected] of MATRIX) {
      for (const caller of Object.keys(CALLERS)) {
        const body = method === 'PUT' ? JSON.stringify({ revision, config: { version: 1, floors: [] } }) : undefined;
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

// Step 10 (owner, 2026-12-18): private data waits for the household PIN on a tablet.
// A todo until the backend keeps the household window (B2); the matrix above shows today's answers.
const PRIVATE = [
  ['GET', `/api/ha/calendar?week=${thisMonday()}`], ['GET', '/api/ha/network'], ['GET', '/api/ha/avatar/person.p'],
];
test('a tablet without the household window gets no calendar events, network data, pictures or people', { todo: 'B2: the household window is not built yet' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'authz-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const auth = { handle: async () => false, handleApi: async () => false, foreign: () => false, session: (req) => CALLERS[req.headers['x-caller']] || null };
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const withPerson = { ...ha, states: () => ({ 'light.x': { s: 'on', a: {}, lc: 1 }, 'person.p': { s: 'home', a: { friendly_name: 'P' }, lc: 1 } }) };
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha: withPerson, avatars, calendars, configStore, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path, caller) => new Promise((done) => {
    request({ host: '127.0.0.1', port: server.address().port, path, headers: { 'x-caller': caller } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode, body }));
    }).end();
  });
  try {
    for (const [, path] of PRIVATE) {
      assert.equal((await get(path, 'device')).status, 403, `${path} as a tablet`);
      assert.equal((await get(path, 'person')).status, 200, `${path} as a person`);
    }
    assert.ok(!(await get('/api/ha/states', 'device')).body.includes('person.p'), 'no person states for a tablet');
    assert.ok((await get('/api/ha/states', 'person')).body.includes('person.p'));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no API route escapes the matrix: every route in the backend is listed', () => {
  const src = ['app.js', 'config-store.js'].map((f) => readFileSync(new URL(`../../app/backend/${f}`, import.meta.url), 'utf8')).join('\n');
  const routes = new Set([...src.matchAll(/pathname(?:\s*===|\s*!==)\s*'(\/api[^']*)'/g)].map((m) => m[1]));
  const prefixes = [...src.matchAll(/pathname\.startsWith\('(\/api\/[^']+)'\)/g)].map((m) => m[1]);
  const listed = new Set(MATRIX.map(([, path]) => path.split('?')[0]).concat('/api/ha/stream', '/api/ha/energy'));
  const missing = [...routes].filter((r) => !listed.has(r)).concat(prefixes.filter((p) => ![...listed].some((l) => l.startsWith(p))));
  assert.deepEqual(missing, [], 'add the route to MATRIX in this test (energy and devices are covered in their own tests)');
});
