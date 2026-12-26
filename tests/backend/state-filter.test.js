// Audit 2026-12-21, findings 1 and 2: free text that carries an address, a
// coordinate or a token never reaches the browser, and entities hidden in Home
// Assistant stay in the backend (people excepted, and the ones the dashboard
// reads anyway), in /api/ha/states and in /api/ha/stream alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeHa, TOKEN, DATA } from './fake-ha.js';
import { createHa, cleanState, isSensitive } from '../../app/backend/ha.js';
import { createHandler } from '../../app/backend/app.js';
import { entityIds, shapePrefs } from '../../app/backend/energy.js';

const quiet = { info() {}, warn() {}, error() {} };
const fast = { setTimeout: (f, ms) => setTimeout(f, ms / 100), clearTimeout, setInterval: (f, ms) => setInterval(f, ms / 100), clearInterval };
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 10));
  }
};
// Synthetic values only: documentation ranges (RFC 5737, 3849, 7042), a
// coordinate pair near 0,0 and tokens put together here.
const JWT = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ0ZXN0In0', 'x'].join('.');
const SENSITIVE = [
  'Connected to 192.0.2.25', 'Router at 198.51.100.1.', 'http://192.0.2.7:8123/api', 'host 192.0.2.1:443', 'gw [2001:db8::1] up',
  '00:00:5e:00:53:01 is online', '0.37021, -0.89517', JWT, `key ${'9f8e7d6c5b4a3928'.repeat(2)}`,
];
const ORDINARY = [
  'on', 'off', 'unavailable', '21.5', '-3.25', '2026-12-21T10:00:00+00:00', '12:00:00', '2026.12.1', 'firmware 4.3.2',
  'Living room', 'charging', 'above_horizon', 'Some Song Title (Live)', 'abcdefghijklmnopqrstuvwxyzabcdefghij', 'heat_cool',
];

test('free text with an address, a coordinate pair or a token is sensitive; ordinary states are not', () => {
  for (const v of SENSITIVE) assert.ok(isSensitive(v), v);
  for (const v of ORDINARY) assert.ok(!isSensitive(v), v);
  for (const v of [null, undefined, 7, ['192.0.2.1'], {}]) assert.ok(!isSensitive(v), String(v));
});

test('cleanState: a sensitive state withholds the entity, a sensitive attribute is dropped', () => {
  for (const s of SENSITIVE) assert.equal(cleanState({ s, a: {}, lc: 1 }, 'sensor.status_one'), null, s);
  const named = cleanState({ s: 'on', a: { friendly_name: 'Lamp at 192.0.2.9' }, lc: 1 }, 'light.one');
  assert.deepEqual(named.a, {}, 'an allowed attribute with an embedded address');
  const playing = cleanState({ s: 'playing', a: { media_title: 'Song', media_artist: JWT }, lc: 1 }, 'media_player.one');
  assert.deepEqual(playing.a, { media_title: 'Song' });
  assert.equal(cleanState({ s: 'Partly cloudy', a: {}, lc: 1 }, 'sensor.weather_text').s, 'Partly cloudy', 'a text sensor still works');
});

test('energy: every entity the Energy settings name is needed, statistics and power sensors alike', () => {
  const shape = shapePrefs({
    energy_sources: [{ type: 'grid', flow_from: [{ stat_energy_from: 'sensor.grid_in' }], flow_to: [], power_config: { stat_rate: 'sensor.grid_power' } }],
    device_consumption: [{ stat_consumption: 'sensor.fridge_kwh', stat_rate: 'sensor.fridge_w', name: 'Fridge' }],
  });
  assert.deepEqual([...entityIds(shape)].sort(), ['sensor.fridge_kwh', 'sensor.fridge_w', 'sensor.grid_in', 'sensor.grid_power']);
});

// The fake registry hides sensor.temp_one (hidden_by: user); person.hidden_one is hidden too.
const STATES = {
  'light.lamp_one': { s: 'on', a: {}, lc: 1 },
  'sensor.temp_one': { s: '21.5', a: { unit_of_measurement: '°C' }, lc: 1 },
  'sensor.power_one': { s: '300', a: { unit_of_measurement: 'W' }, lc: 1 },
  'person.hidden_one': { s: 'home', a: { friendly_name: 'H' }, lc: 1 },
};
const REG = DATA['config/entity_registry/list'];
const DATA_HIDDEN = {
  ...DATA,
  'config/entity_registry/list': [
    ...REG,
    { entity_id: 'sensor.power_one', area_id: null, device_id: null, name: 'Power', disabled_by: null, hidden_by: 'integration' },
    { entity_id: 'person.hidden_one', area_id: null, device_id: null, name: 'H', disabled_by: null, hidden_by: 'user' },
  ],
};

async function world(keep) {
  const fake = await startFakeHa({ data: DATA_HIDDEN, states: STATES });
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet, timers: fast, keep });
  const dir = mkdtempSync(join(tmpdir(), 'hidden-'));
  const auth = { handle: async () => false, handleApi: async () => false, foreign: () => false, session: () => ({ kind: 'person', name: 'P', sub: 'p', signedIn: Date.now() }) };
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, log: quiet }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  ha.start();
  await until(() => ha.states());
  const get = (path, firstEvent = false) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        text += c;
        if (firstEvent && text.includes('\n\n')) req.destroy();
      });
      res.on('close', () => done(text));
    });
    req.on('error', () => {});
    req.end();
  });
  return { fake, ha, get, done: async () => { ha.stop(); server.close(); await fake.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('hidden entities stay in the backend: states, stream, changes and removals', async () => {
  const w = await world(() => new Set());
  const changes = [];
  w.ha.onChange((c) => changes.push(c));
  try {
    const states = await w.get('/api/ha/states');
    const stream = await w.get('/api/ha/stream', true);
    for (const [name, text] of [['/api/ha/states', states], ['/api/ha/stream', stream]]) {
      assert.ok(text.includes('light.lamp_one'), `${name}: a shown entity is there`);
      assert.ok(!text.includes('sensor.temp_one') && !text.includes('sensor.power_one'), `${name}: no hidden entity`);
      assert.ok(text.includes('person.hidden_one'), `${name}: people keep their own setting`);
    }
    w.fake.pushStates({ c: { 'sensor.temp_one': { '+': { s: '22' } } }, a: { 'light.two': { s: 'off', a: {}, lc: 2 } } });
    await until(() => changes.some((c) => c.set && 'light.two' in c.set));
    w.fake.pushStates({ r: ['sensor.temp_one', 'light.two'] });
    await until(() => changes.some((c) => c.remove && c.remove.includes('light.two')));
    assert.ok(!JSON.stringify(changes).includes('sensor.temp_one'), 'a hidden entity is never named, not in a change and not in a removal');
  } finally {
    await w.done();
  }
});

test('the registry does not name hidden entities either, nor a device that has nothing else', async () => {
  const w = await world(() => new Set());
  try {
    const text = await w.get('/api/ha/registry');
    const registry = JSON.parse(text);
    assert.deepEqual(registry.entities.map((e) => e.id).filter((id) => !id.startsWith('person.')), ['light.lamp_one', 'switch.setting_one']);
    assert.ok(!text.includes('sensor.temp_one') && !text.includes('sensor.power_one') && !text.includes('Sensor one'));
    assert.ok(text.includes('person.hidden_one'), 'people keep their own setting');
    assert.ok(!JSON.stringify(w.ha.guestRegistry()).includes('sensor.temp_one'), 'nor on a tablet');
  } finally {
    await w.done();
  }
});

test('a hidden entity the dashboard needs (Energy settings, a mapping) is still sent', async () => {
  const w = await world(() => new Set(['sensor.power_one']));
  try {
    const named = JSON.parse(await w.get('/api/ha/registry')).entities.map((e) => e.id);
    assert.ok(named.includes('sensor.power_one') && !named.includes('sensor.temp_one'), 'in the registry too: the energy screen shows its name');
    const states = JSON.parse(await w.get('/api/ha/states'));
    const ids = Object.keys(states.states || states);
    assert.ok(ids.includes('sensor.power_one'), 'needed although hidden');
    assert.ok(!ids.includes('sensor.temp_one'), 'not needed, so withheld');
  } finally {
    await w.done();
  }
});
