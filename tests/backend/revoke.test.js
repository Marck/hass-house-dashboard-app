// Audit 2026-12-21, finding 3: a tablet removed while its household window is
// open gets nothing more: its stream ends at the next write, without the private
// states, and /api/me answers 401, which makes the browser wipe (guard.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { createConfigStore } from '../../app/backend/config-store.js';
import { jsonFile } from '../../app/backend/devices.js';
import { createCommands } from '../../app/backend/commands.js';

test('a tablet removed with its household window open: the stream ends without private states, /api/me is 401', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'revoke-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  let removed = false;
  const callers = {
    device: () => (removed ? null : { kind: 'device', name: 'tablet', id: 'd1' }),
    fresh: () => ({ kind: 'person', name: 'P', sub: 'p', signedIn: Date.now() }),
  };
  const auth = { handle: async () => false, handleApi: async () => false, foreign: () => false, session: (req) => (callers[req.headers['x-caller']] || (() => null))() };
  const STATES = { 'light.x': { s: 'on', a: {}, lc: 1 }, 'person.p': { s: 'home', a: { friendly_name: 'P' }, lc: 1 } };
  const listeners = new Set();
  const registry = { floors: [], areas: [], devices: 0, deviceNames: {}, entities: [{ id: 'light.x' }, { id: 'person.p' }] };
  const ha = {
    status: () => ({ state: 'connected' }), registry: () => registry, guestRegistry: () => ({ ...registry, entities: [registry.entities[0]] }),
    states: () => STATES, privateIds: () => new Set(['person.p']), network: () => ({ unifi: null, zigbee: null, speedtest: null }),
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, calendars: () => [], personPicture: () => null,
  };
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const commands = createCommands({ ha, store: jsonFile(join(dir, 'commands.json')), enabled: false, devices: () => (removed ? [] : [{ id: 'd1' }]) });
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, configStore, commands, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  const call = (method, path, caller, json) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { 'x-caller': caller } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode, body }));
    });
    req.end(json ? JSON.stringify(json) : undefined);
  });
  const until = async (check) => { for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10)); };
  let text = '';
  let ended = false;
  const streamReq = request({ host: '127.0.0.1', port, path: '/api/ha/stream', headers: { 'x-caller': 'device' } }, (res) => {
    res.setEncoding('utf8');
    res.on('data', (c) => { text += c; });
    res.on('end', () => { ended = true; });
  });
  streamReq.on('error', () => {});
  try {
    assert.equal((await call('PUT', '/api/tablet/pin', 'fresh', { device: 'd1', which: 'household', pin: '246802' })).status, 200);
    assert.equal((await call('POST', '/api/lock', 'device', { action: 'household', pin: '246802' })).status, 200, 'the household window is open');
    streamReq.end();
    await until(() => text.includes('person.p'));
    assert.ok(text.includes('person.p'), 'private states flow while the window is open');
    const before = text.length;

    removed = true;
    // A change it would no longer get (a private state) is enough to end the stream.
    listeners.forEach((fn) => fn({ set: { 'person.p': { s: 'not_home', a: {}, lc: 2 } }, remove: [] }));
    await until(() => ended);
    assert.ok(ended, 'the stream ended at the next change');
    assert.equal(text.slice(before), '', 'nothing was written after the removal');
    assert.equal((await call('GET', '/api/me', 'device')).status, 401, 'the browser learns it is removed');
    assert.equal((await call('GET', '/api/ha/states', 'device')).status, 401);
  } finally {
    streamReq.destroy();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
