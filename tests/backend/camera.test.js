// Cameras (owner, 2026-12-20): private by default like people and the network,
// unless a person makes one visible to guests (a babycam). The image comes from
// Home Assistant's camera proxy through the backend; its URL and access token
// never reach the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCameras, cameraWidth, CAMERA_CACHE_MS, CAMERA_WIDTHS } from '../../app/backend/camera.js';
import { cleanState, privateEntities } from '../../app/backend/ha.js';
import { createCommands, EXEMPT_DOMAINS } from '../../app/backend/commands.js';
import { createHandler } from '../../app/backend/app.js';
import { createConfigStore } from '../../app/backend/config-store.js';
import { jsonFile } from '../../app/backend/devices.js';

const image = (status = 200, type = 'image/jpeg', body = [1, 2, 3]) => new Response(Uint8Array.from(body), { status, headers: { 'content-type': type } });

test('snapshots: from Home Assistant\'s own address with the token, off is off, anything else is no image', async () => {
  const asked = [];
  let answer = image();
  const fetchImpl = async (url, init) => { asked.push({ url, auth: init.headers.Authorization, redirect: init.redirect }); return answer; };
  let t = 0;
  const cams = createCameras({ base: 'http://ha.invalid:8123/', token: () => 'tok', fetchImpl, now: () => t });
  const got = await cams.get('camera.baby', 640);
  assert.equal(got.type, 'image/jpeg');
  assert.deepEqual(asked[0], { url: 'http://ha.invalid:8123/api/camera_proxy/camera.baby?width=640', auth: 'Bearer tok', redirect: 'error' });
  for (const bad of ['light.x', 'camera.../x', 'camera.a?b', 'camera.A']) assert.equal(await cams.get(bad, 640), null, bad);
  assert.equal(await cams.get('camera.baby', 999), null, 'only the fixed widths');
  assert.equal(asked.length, 1, 'nothing fetched for a refused id or width');
  t += CAMERA_CACHE_MS;
  answer = image(503);
  assert.deepEqual(await cams.get('camera.baby', 640), { off: true });
  t += CAMERA_CACHE_MS;
  answer = image(200, 'text/html');
  assert.equal(await cams.get('camera.baby', 640), null, 'not an image');
  t += CAMERA_CACHE_MS;
  answer = image(401);
  assert.equal(await cams.get('camera.baby', 640), null);
});

test('snapshots: many tablets at once make one request per camera and size', async () => {
  let n = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const cams = createCameras({ base: 'http://ha', token: () => 't', fetchImpl: async () => { n += 1; await gate; return image(); } });
  const all = Promise.all([1, 2, 3, 4].map(() => cams.get('camera.baby', 320)));
  release();
  await all;
  await cams.get('camera.baby', 320);
  assert.equal(n, 1, 'in flight and cached requests are shared');
  assert.ok(CAMERA_CACHE_MS <= 10_000, 'a snapshot is never older than a few seconds');
});

test('a width is snapped to an allowed one', () => {
  assert.equal(cameraWidth('100'), CAMERA_WIDTHS[0]);
  assert.equal(cameraWidth('641'), 1280);
  assert.equal(cameraWidth('99999'), CAMERA_WIDTHS[CAMERA_WIDTHS.length - 1]);
  assert.equal(cameraWidth(null), CAMERA_WIDTHS[0]);
  assert.equal(cameraWidth('abc'), CAMERA_WIDTHS[CAMERA_WIDTHS.length - 1]);
});

test('a camera\'s state reaches the browser without its picture URL or access token', () => {
  const st = cleanState({ s: 'idle', a: { friendly_name: 'Baby', entity_picture: '/api/camera_proxy/camera.baby?token=abc', access_token: 'abc', brand: 'X' } }, 'camera.baby');
  assert.deepEqual(st.a, { friendly_name: 'Baby' });
  assert.ok(!JSON.stringify(st).includes('abc'));
});

test('a lock reported as a binary sensor is private, other binary sensors are not', () => {
  const ids = privateEntities([
    { entity_id: 'binary_sensor.front_lock', device_class: null, original_device_class: 'lock' },
    { entity_id: 'binary_sensor.back_lock', device_class: 'lock' },
    { entity_id: 'binary_sensor.front_door', original_device_class: 'door' },
  ]);
  assert.deepEqual([...ids].sort(), ['binary_sensor.back_lock', 'binary_sensor.front_lock']);
});

test('cameras, alarm panels and locks are private until a person exempts one; people and phones never', () => {
  let entities = {};
  const ha = { privateIds: () => new Set(['sensor.phone_battery']) };
  const commands = createCommands({ ha, household: () => ({ entities }), enabled: false });
  for (const id of ['camera.baby', 'alarm_control_panel.house', 'lock.front', 'person.p', 'device_tracker.phone', 'sensor.phone_battery']) {
    assert.equal(commands.isPrivate(id), true, id);
  }
  assert.equal(commands.isPrivate('light.x'), false);
  entities = { 'camera.baby': { guest: true }, 'lock.front': { guest: true }, 'person.p': { guest: true }, 'sensor.phone_battery': { guest: true }, 'camera.hall': { guest: 'yes' } };
  assert.equal(commands.isPrivate('camera.baby'), false, 'exempted');
  assert.equal(commands.isPrivate('lock.front'), false, 'exempted');
  assert.equal(commands.isPrivate('camera.hall'), true, 'only exactly true');
  assert.equal(commands.isPrivate('person.p'), true, 'a person is never exempt');
  assert.equal(commands.isPrivate('sensor.phone_battery'), true, 'nor a phone');
  assert.deepEqual([...commands.exempt()].sort(), ['camera.baby', 'lock.front']);
  assert.deepEqual(EXEMPT_DOMAINS, ['camera', 'alarm_control_panel', 'lock']);
});

test('the camera route: private for a tablet until exempted, then shown; never an unknown or hidden camera', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cam-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const callers = { device: { kind: 'device', name: 't', id: 'd1' }, person: { kind: 'person', name: 'P', sub: 'p', signedIn: Date.now() } };
  const auth = { handle: async () => false, handleApi: async () => false, foreign: (req) => Boolean(req.headers.origin), session: (req) => callers[req.headers['x-caller']] || null };
  const configStore = createConfigStore({ store: jsonFile(join(dir, 'config.json')) });
  const registry = { floors: [], areas: [], devices: 0, deviceNames: {}, entities: [{ id: 'camera.baby', domain: 'camera' }, { id: 'camera.hall', domain: 'camera' }, { id: 'camera.hidden', domain: 'camera', hidden: true }, { id: 'light.x', domain: 'light' }] };
  const exemptAsked = [];
  const ha = {
    status: () => ({ state: 'connected' }), states: () => ({}), onChange: () => () => {}, registry: () => registry, privateIds: () => new Set(),
    guestRegistry: (exempt) => { exemptAsked.push([...exempt]); return { ...registry, entities: registry.entities.filter((e) => e.domain !== 'camera' || exempt.has(e.id)) }; },
  };
  const fetched = [];
  const cameras = { get: async (id, w) => { fetched.push([id, w]); return id === 'camera.hall' ? { off: true } : { type: 'image/jpeg', body: Buffer.from([9]) }; } };
  const commands = createCommands({ ha, household: () => configStore.get().config || {}, enabled: false, devices: () => [{ id: 'd1' }] });
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, cameras, configStore, commands, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = (method, path, caller, json) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { 'x-caller': caller } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode, type: res.headers['content-type'], cache: res.headers['cache-control'], body }));
    });
    req.end(json ? JSON.stringify(json) : undefined);
  });
  try {
    assert.equal((await call('GET', '/api/ha/camera/camera.baby', 'none')).status, 401);
    assert.equal((await call('GET', '/api/ha/camera/camera.baby', 'device')).status, 403, 'private for a tablet');
    assert.equal((await call('GET', '/api/ha/camera/camera.nope', 'device')).status, 403, 'the same answer for one that does not exist');
    assert.ok(!(await call('GET', '/api/ha/registry', 'device')).body.includes('camera.baby'), 'and not in its registry');
    const mine = await call('GET', '/api/ha/camera/camera.baby?w=640', 'person');
    assert.equal(mine.status, 200);
    assert.equal(mine.type, 'image/jpeg');
    assert.equal(mine.cache, 'no-store');
    assert.deepEqual(fetched.at(-1), ['camera.baby', 640]);
    assert.equal((await call('GET', '/api/ha/camera/camera.hall', 'person')).status, 503, 'a camera that is off');
    for (const path of ['camera.nope', 'camera.hidden', 'light.x', 'camera.baby%2F..%2Fx', 'camera.BABY']) {
      assert.equal((await call('GET', `/api/ha/camera/${path}`, 'person')).status, 404, path);
    }
    assert.equal((await call('PUT', '/api/config', 'device', { revision: 0, config: { version: 1, entities: { 'camera.baby': { guest: true } } } })).status, 403, 'a tablet cannot exempt a camera');
    assert.equal((await call('PUT', '/api/config', 'person', { revision: 0, config: { version: 1, entities: { 'camera.baby': { guest: true } } } })).status, 200);
    assert.equal((await call('GET', '/api/ha/camera/camera.baby', 'device')).status, 200, 'exempted: shown to guests');
    assert.equal((await call('GET', '/api/ha/camera/camera.hall', 'device')).status, 403, 'another camera stays private');
    assert.ok((await call('GET', '/api/ha/registry', 'device')).body.includes('camera.baby'), 'in the guest registry');
    assert.deepEqual(exemptAsked.at(-1), ['camera.baby']);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
