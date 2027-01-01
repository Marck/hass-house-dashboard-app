// Security review (PROJECT_PLAN 7.4): no Home Assistant token, picture token,
// context, user id or Home Assistant address in any API answer or stream event,
// for a person or a tablet; and __proto__ in a request body changes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeHa, STATES, TOKEN } from './fake-ha.js';
import { createHandler } from '../../app/backend/app.js';
import { createHa, haSettings } from '../../app/backend/ha.js';
import { createConfigStore } from '../../app/backend/config-store.js';
import { createCommands } from '../../app/backend/commands.js';
import { jsonFile } from '../../app/backend/devices.js';
import { normalizeConfig } from '../../app/frontend/js/config.js';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';

const quiet = { info() {}, warn() {}, error() {} };
const CALLERS = {
  person: { kind: 'person', name: 'P', sub: 'p', key: 'kp', signedIn: Date.now() },
  device: { kind: 'device', name: 'T', id: 'd1' },
};

async function world() {
  const cover = '/api/media_player_proxy/media_player.one?token=player-token-not-real&cache=0123';
  const fake = await startFakeHa({ states: { ...STATES, 'media_player.one': { s: 'playing', a: { media_title: 'Song', entity_picture: cover }, lc: 1 }, 'media_player.two': { s: 'playing', a: { entity_picture: 'https://covers.example.invalid/two' }, lc: 1 } } });
  const dir = mkdtempSync(join(tmpdir(), 'leak-'));
  const ha = createHa({ ...haSettings({ HASS_URL: `http://127.0.0.1:${fake.port}`, HASS_TOKEN: TOKEN }), log: quiet });
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const commands = createCommands({ ha, store: jsonFile(join(dir, 'commands.json')), enabled: false, household: () => configStore.get().config || {}, log: quiet });
  const auth = { handle: async () => false, handleApi: async () => false, foreign: () => false, session: (req) => CALLERS[req.headers['x-caller']] || null };
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, configStore, commands, log: quiet }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  ha.start();
  for (let i = 0; i < 100 && !ha.states(); i += 1) await new Promise((r) => setTimeout(r, 20));
  const call = (method, path, caller, body) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { 'x-caller': caller, 'content-type': 'application/json' } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        text += c;
        if (path.endsWith('/stream') && text.includes('\n\n')) req.destroy(); // the first event is enough
      });
      res.on('close', () => done({ status: res.statusCode, text }));
    });
    req.on('error', () => {});
    req.end(body);
  });
  return {
    fake, ha, call,
    done: () => { ha.stop(); server.close(); fake.close && fake.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test('no credential, context or Home Assistant address in any answer or stream event', async () => {
  const w = await world();
  try {
    assert.ok(w.ha.states(), 'states loaded from the fake Home Assistant');
    const leaks = [TOKEN, 'cam-token-not-real', 'user-not-real', 'ctx1', 'ctx2', `127.0.0.1:${w.fake.port}`, 'camera_proxy', 'access_token', 'entity_picture', 'media_player_proxy', 'player-token-not-real', 'covers.example.invalid'];
    const routes = ['/api/info', '/api/me', '/api/ha', '/api/ha/states', '/api/ha/registry', '/api/ha/network', '/api/ha/calendars', '/api/ha/waste', '/api/ha/forecast', '/api/ha/helpers', '/healthz/data', '/api/config', '/api/tablet', '/api/ha/stream'];
    let answered = 0;
    for (const caller of Object.keys(CALLERS)) {
      for (const path of routes) {
        const res = await w.call('GET', path, caller);
        if (res.text) answered += 1;
        for (const leak of leaks) assert.ok(!res.text.includes(leak), `${caller} ${path}: ${leak}`);
      }
    }
    assert.ok(answered >= 16, 'the routes answered with content');
    assert.match((await w.call('GET', '/api/ha/stream', 'person')).text, /^event: states/);
  } finally { w.done(); }
});

test('__proto__ in a body changes no prototype and is refused where keys are checked', async () => {
  const w = await world();
  try {
    const evil = (extra) => `{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}${extra}}`;
    assert.equal((await w.call('POST', '/api/command', 'person', evil(',"command":"light.turn_on","entity":"light.lamp_one"'))).status >= 400, true);
    assert.equal((await w.call('POST', '/api/command', 'person', '{"command":"light.turn_on","entity":"light.lamp_one","params":{"__proto__":{"x":1}}}')).status >= 400, true);
    assert.equal((await w.call('POST', '/api/lock', 'device', evil(',"action":"lock"'))).status, 400);
    const put = await w.call('PUT', '/api/config', 'person', `{"revision":0,"config":{"version":1,"__proto__":{"polluted":true},"entities":{"__proto__":{"readOnly":true}}}}`);
    assert.equal(put.status, 200);
    assert.equal(({}).polluted, undefined, 'Object.prototype untouched');
    assert.equal(Object.prototype.readOnly, undefined);
    // The browser normalizes what it loads: the key stays inert there too.
    const loaded = normalizeConfig(JSON.parse((await w.call('GET', '/api/config', 'person')).text).config, createFixture());
    assert.equal(({}).polluted, undefined);
    assert.equal(loaded.polluted, undefined);
    assert.equal(Object.getPrototypeOf(loaded.entities), Object.prototype);
    assert.equal(loaded.entities.readOnly, undefined);
  } finally { w.done(); }
});
