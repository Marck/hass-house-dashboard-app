import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { createConfigStore, CONFIG_MAX_BYTES } from '../../app/backend/config-store.js';
import { createConfigHistory } from '../../app/backend/config-history.js';
import { jsonFile } from '../../app/backend/devices.js';

const dir = mkdtempSync(join(tmpdir(), 'hhd-config-'));
const file = join(dir, 'config.json');
let server;
let store;

// A stand-in for the sign-in: the test says who is asking, and whether the request is cross-site.
const fakeAuth = {
  handle: async () => false,
  handleApi: async () => false,
  session: (req) => ({ person: { kind: 'person', name: 'A' }, device: { kind: 'device', name: 'T' } })[req.headers['x-who']] || null,
  foreign: (req) => req.headers['x-foreign'] === '1',
};

const lines = [];
function start() {
  store = createConfigStore({ store: jsonFile(file), log: { info: (l) => lines.push(l) } });
  server = createServer(createHandler({ mode: 'demo', root: dir, auth: fakeAuth, configStore: store }));
  return new Promise((done) => server.listen(0, '127.0.0.1', done));
}
before(start);
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

function call(method, who, body, headers = {}) {
  return new Promise((done) => {
    const req = request({
      host: '127.0.0.1', port: server.address().port, path: '/api/config', method,
      headers: { ...(who ? { 'x-who': who } : {}), 'content-type': 'application/json', ...headers },
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => done({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', () => done({ status: 0, body: null }));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const cfg = (label) => ({ version: 1, floors: [], label });

test('needs a session; empty at first', async () => {
  assert.equal((await call('GET', null)).status, 401);
  assert.deepEqual((await call('GET', 'device')).body, { revision: 0, config: null });
});

test('a person saves; a device reads but may not write; a cross-site write is refused', async () => {
  assert.deepEqual((await call('PUT', 'person', { revision: 0, config: cfg('one') })).body, { revision: 1 });
  assert.deepEqual((await call('GET', 'device')).body, { revision: 1, config: cfg('one') });
  assert.equal((await call('PUT', 'device', { revision: 1, config: cfg('tablet') })).status, 403);
  assert.equal((await call('PUT', 'person', { revision: 1, config: cfg('x') }, { 'x-foreign': '1' })).status, 403);
  assert.equal((await call('GET', 'person')).body.config.label, 'one');
  assert.match(lines.join('\n'), /^settings: saved by person [0-9a-f]{8}, revision 1$/, 'the log says that it was saved, not what');
});

test('a save based on an older revision is refused with the current state', async () => {
  const stale = await call('PUT', 'person', { revision: 0, config: cfg('old') });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.config.label, 'one', 'the newer configuration is returned, not overwritten');
});

test('only a configuration object with a version, within the size limit', async () => {
  for (const bad of [{ revision: 1 }, { revision: 1, config: [] }, { revision: 1, config: { floors: [] } }, { revision: 1, config: 'x' }]) {
    assert.equal((await call('PUT', 'person', bad)).status, 400, JSON.stringify(bad));
  }
  const huge = await call('PUT', 'person', { revision: 1, config: { version: 1, pad: 'x'.repeat(CONFIG_MAX_BYTES) } });
  assert.notEqual(huge.status, 200);
  assert.equal(store.get().revision, 1);
});

test('kept across a restart, in a file only the backend may read', async () => {
  server.close();
  await start();
  assert.deepEqual((await call('GET', 'person')).body, { revision: 1, config: cfg('one') });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).config);
});

test('a saved configuration is reported once to the backend (so withheld people are re-applied), a refused one is not', async () => {
  const saved = [];
  const own = createConfigStore({ store: jsonFile(join(dir, 'other.json')), onSave: (config) => saved.push(config.label) });
  const srv = createServer(createHandler({ mode: 'demo', root: dir, auth: fakeAuth, configStore: own }));
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const put = (who, body) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: srv.address().port, path: '/api/config', method: 'PUT', headers: { 'x-who': who, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
    req.end(JSON.stringify(body));
  });
  try {
    assert.equal(await put('person', { revision: 0, config: cfg('a') }), 200);
    assert.equal(await put('device', { revision: 1, config: cfg('b') }), 403);
    assert.equal(await put('person', { revision: 0, config: cfg('c') }), 409);
    assert.deepEqual(saved, ['a']);
  } finally {
    srv.close();
  }
});

test('a tablet without its household window gets the configuration without people and calendars', async () => {
  const current = (await call('GET', 'person')).body.revision;
  const full = { version: 1, floors: [], label: 'house', people: { hidden: ['person.someone'] }, calendar: { ids: ['calendar.someone'], colors: {} } };
  assert.equal((await call('PUT', 'person', { revision: current, config: full })).status, 200);
  const guest = (await call('GET', 'device')).body;
  assert.equal(guest.view, 'guest');
  assert.equal(guest.revision, current + 1);
  assert.deepEqual(guest.config, { version: 1, floors: [], label: 'house' });
  assert.ok(!JSON.stringify(guest).includes('someone'));
  const person = (await call('GET', 'person')).body;
  assert.deepEqual(person.config, full);
  assert.equal(person.view, undefined);
});

test('a tablet gets the names of the favourites, never the address behind them; a person gets both', async () => {
  const current = (await call('GET', 'person')).body.revision;
  const music = { multi: true, favs: [{ id: 'jazz', name: 'Jazz', url: 'https://radio.example/x?token=secret' }] };
  assert.equal((await call('PUT', 'person', { revision: current, config: { version: 1, floors: [], music } })).status, 200);
  const guest = (await call('GET', 'device')).body;
  assert.deepEqual([guest.view, guest.config.music], ['guest', { multi: true, favs: [{ id: 'jazz', name: 'Jazz' }] }]);
  assert.ok(!JSON.stringify(guest).includes('radio.example'));
  assert.deepEqual((await call('GET', 'person')).body.config.music, music);
});

test('the chosen helpers and the doorbell go out, nothing else of the household\'s options', async () => {
  const { chosenIds } = await import('../../app/backend/config-store.js');
  assert.deepEqual(chosenIds({ entities: { 'input_boolean.a': { commands: true }, 'input_boolean.b': { quiet: true }, 'switch.c': { commands: true } }, doorbell: { bell: 'event.front', camera: 'camera.front' } }), ['input_boolean.a', 'event.front']);
  for (const odd of [null, {}, { entities: [], doorbell: { bell: null } }, { entities: 'x', doorbell: 5 }]) assert.deepEqual(chosenIds(odd), []);
});

test('the entities a configuration reads are kept from Home Assistant\'s hidden ones: energy, costs, charging', async () => {
  const { mappedIds } = await import('../../app/backend/config-store.js');
  assert.deepEqual(mappedIds({
    energy: { map: { solar: 'sensor.a', grid: 'auto' } },
    costs: { map: { power: 'input_number.b', gas: { amount: 1 }, feed: null }, fee: { amount: null, per: 'kwh', entity: 'input_number.c' }, fixed: { grid: { amount: 3, entity: null }, water: { entity: 'input_number.d' } } },
    ev: { map: { soc: 'sensor.e' } },
  }), ['sensor.a', 'auto', 'input_number.b', 'sensor.e', 'input_number.c', 'input_number.d']);
  [null, undefined, {}, { costs: 'x' }, { costs: { map: 3, fixed: null } }].forEach((cfg) => assert.deepEqual(mappedIds(cfg), []));
});

test('machines: the helpers a household chose, or the ones whose id says so; the page finds the same', async () => {
  const { machineIds } = await import('../../app/backend/config-store.js');
  const all = ['input_select.washing_machine_status', 'input_select.droger_status', 'input_select.vaatwasser_toestand', 'input_select.dishwasher_state', 'input_select.sleep_mode', 'input_select.dishwasher_program', 'input_select.car_wash'];
  assert.deepEqual(machineIds(null, all), all.slice(0, 4));
  assert.deepEqual(machineIds({ machines: ['input_select.sleep_mode', 7, null] }, all), ['input_select.sleep_mode']);
  assert.deepEqual(machineIds({ machines: [] }, all), [], 'none, on purpose');
  const { foundMachines } = await import('../../app/frontend/js/machines.js');
  assert.deepEqual(foundMachines(all), machineIds(null, all));
});

test('a file that is there but cannot be read is never taken for an empty one', () => {
  const own = mkdtempSync(join(tmpdir(), 'hhd-store-'));
  const path = join(own, 'x.json');
  const warned = [];
  const log = { warn: (line) => warned.push(line) };
  try {
    assert.equal(jsonFile(path, log, { must: true }).read(), null, 'never written: empty');
    jsonFile(path, log).write({ a: 1 });
    assert.deepEqual(jsonFile(path, log, { must: true }).read(), { a: 1 });
    writeFileSync(path, '{"a":');
    assert.throws(() => jsonFile(path, log, { must: true }).read(), /x\.json is damaged/);
    assert.deepEqual(warned, []);
    assert.equal(jsonFile(path, log).read(), null, 'what only makes people sign in again starts empty');
    assert.equal(warned.length, 1);
    rmSync(path);
    mkdirSync(path); // stands for a volume that does not answer
    assert.throws(() => jsonFile(path, log).read(), /cannot be read \(EISDIR\)/);
    assert.throws(() => jsonFile(path, log, { must: true }).read(), /cannot be read \(EISDIR\)/);
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
});

test('an earlier version can be put back, and that can be taken back too', async () => {
  const own = mkdtempSync(join(tmpdir(), 'hhd-earlier-'));
  let at = 1_800_000_000_000;
  const log = [];
  const kept = createConfigStore({ store: jsonFile(join(own, 'config.json')), history: createConfigHistory({ store: jsonFile(join(own, 'history.json')), now: () => at }), log: { info: (l) => log.push(l), warn() {} } });
  const srv = createServer(createHandler({ mode: 'demo', root: own, auth: fakeAuth, configStore: kept }));
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const ask = async (method, path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'x-who': 'person', 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const save = (revision, label) => ask('PUT', '/api/config', { revision, config: { version: 1, rooms: { a: { label } } } });
  try {
    await save(0, 'one');
    at += 11 * 60_000;
    await save(1, 'two');
    const { body } = await ask('GET', '/api/config/history');
    assert.deepEqual(body.versions, [{ revision: 1, until: at, parts: ['rooms'] }], 'what it was, without the settings themselves');
    assert.equal((await ask('POST', '/api/config/history', { revision: 1, current: 1 })).status, 409, 'somebody saved meanwhile');
    for (const bad of [{}, { revision: 9, current: 2 }, { revision: '1', current: 2 }]) assert.equal((await ask('POST', '/api/config/history', bad)).status, 404, JSON.stringify(bad));
    assert.equal((await ask('POST', '/api/config/history', { revision: 1, current: 2 }, { 'x-foreign': '1' })).status, 403);
    const back = await ask('POST', '/api/config/history', { revision: 1, current: 2 });
    assert.deepEqual([back.status, back.body.revision, back.body.config.rooms.a.label], [200, 3, 'one']);
    assert.equal(kept.get().config.rooms.a.label, 'one');
    const again = (await ask('GET', '/api/config/history')).body.versions;
    assert.deepEqual(again.map((v) => v.revision), [2, 1], 'what was replaced a minute ago is there as well');
    assert.equal((await ask('POST', '/api/config/history', { revision: 2, current: 3 })).body.config.rooms.a.label, 'two');
    assert.ok(!log.join().includes('two'), 'nothing of the settings in the log');
    assert.equal(statSync(join(own, 'history.json')).mode & 0o777, 0o600);
  } finally {
    srv.close();
    rmSync(own, { recursive: true, force: true });
  }
});
