// Step 10 tests first (design: docs/phase-2-architecture.md, step 10), written
// before the commands exist, against app/backend/commands.js.
//
// Every refusal case runs twice: "refused, nothing sent" must pass from the
// start (the stub refuses everything) and proves no service call is made; "for
// the right reason" checks the status and reason and is a todo until the
// command module is built (B2, B3). Permitted cases are todos as well. A case
// that is refused for the wrong reason would otherwise pass unnoticed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCommands, RECENT_SIGN_IN_MS, HOUSEHOLD_IDLE_MS } from '../../app/backend/commands.js';
import { jsonFile } from '../../app/backend/devices.js';

const T0 = Date.UTC(2026, 11, 20, 12, 0, 0);
const DAY = 24 * 3600_000;
const BUILT = 'B2/B3: the command module is not built yet';

const STATES = {
  'light.lamp': { s: 'off', a: { supported_color_modes: ['brightness'] }, lc: 1 },
  'light.onoff': { s: 'off', a: { supported_color_modes: ['onoff'] }, lc: 1 },
  'light.gone': { s: 'unavailable', a: {}, lc: 1 },
  'light.restored': { s: 'off', a: { restored: true }, lc: 1 },
  'light.hidden': { s: 'off', a: {}, lc: 1 },
  'light.diag': { s: 'off', a: {}, lc: 1 },
  'light.readonly': { s: 'off', a: {}, lc: 1 },
  'switch.enabled': { s: 'off', a: {}, lc: 1 },
  'switch.plain': { s: 'off', a: {}, lc: 1 },
  'climate.heat': { s: 'heat', a: { hvac_modes: ['off', 'heat'], min_temp: 7, max_temp: 30 }, lc: 1 },
  'media_player.spk': { s: 'playing', a: { supported_features: 16384 | 4 | 32 | 1 }, lc: 1 },
  'scene.evening': { s: 'unknown', a: {}, lc: 1 },
  'sensor.temp': { s: '20', a: { device_class: 'temperature' }, lc: 1 },
  'person.p': { s: 'home', a: { friendly_name: 'P' }, lc: 1 },
};
const REGISTRY = {
  floors: [], areas: [], devices: 0, deviceNames: {},
  entities: Object.keys(STATES).map((id) => ({
    id, domain: id.split('.')[0], name: id, area: null,
    hidden: id === 'light.hidden', category: id === 'light.diag' ? 'diagnostic' : null,
  })),
};
const HOUSEHOLD = { entities: { 'light.readonly': { readOnly: true }, 'switch.enabled': { commands: true }, 'scene.evening': { commands: true } } };

/** One backend: a fake Home Assistant that records every service call, a clock, callers. */
function world({ enabled = true, connected = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'commands-'));
  const calls = [];
  let clock = T0;
  const ha = {
    connected: () => connected,
    registry: () => REGISTRY,
    states: () => STATES,
    callService: async (domain, service, data) => { calls.push({ domain, service, data }); return { context: `ctx${calls.length}` }; },
    onChange: () => () => {},
  };
  const cmd = createCommands({ ha, household: () => HOUSEHOLD, store: jsonFile(join(dir, 'commands.json')), enabled, now: () => clock, log: { info() {}, warn() {}, error() {} } });
  const w = {
    cmd, calls, dir, marked: 0,
    // Called right before the request a case is about: the calls before it were the steps' own.
    mark: () => { w.marked = calls.length; },
    tick: (ms) => { clock += ms; },
    // A session signed in five days ago: still valid (sessions last 7 days without use, 30 at most).
    person: { kind: 'person', sub: 'p1', signedIn: T0 - 5 * DAY, key: 's1' },
    other: { kind: 'person', sub: 'p2', signedIn: T0 - 1 * DAY, key: 's2' },
    fresh: () => ({ kind: 'person', sub: 'p1', signedIn: clock - 60_000, key: 's3' }),
    tablet: { kind: 'device', id: 'd1', key: 't1' },
    tablet2: { kind: 'device', id: 'd2', key: 't2' },
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
  return w;
}

const light = (entity = 'light.lamp', params) => ({ command: 'light.turn_on', entity, ...(params ? { params } : {}) });

/** A tablet whose person set it up: rights, unlock by hold, both PINs. */
async function setUp(w, { rights = { lights: true, music: true }, unlockPin = '111111', householdPin = '222222' } = {}) {
  const p = w.fresh();
  await w.cmd.rights(p, 'd1', rights);
  if (unlockPin) await w.cmd.pin(p, 'd1', 'unlock', unlockPin);
  if (householdPin) await w.cmd.pin(p, 'd1', 'household', householdPin);
}

// Each case: what it proves, the steps (the last answer is checked), and the expected refusal.
const REFUSED = [
  ['no session', async (w) => w.cmd.run(null, light()), 401, 'sign in'],
  ['commands off in the chart (missing)', async (w) => w.cmd.run(w.person, light()), 503, 'off', { enabled: undefined }],
  ['commands off in the chart (invalid value "true")', async (w) => w.cmd.run(w.person, light()), 503, 'off', { enabled: 'true' }],
  ['"stop all commands", people included', async (w) => { await w.cmd.stop(w.person); return w.cmd.run(w.person, light()); }, 503, 'stopped'],
  ['turning commands back on with a sign-in older than 10 minutes', async (w) => { await w.cmd.stop(w.person); return w.cmd.resume(w.person); }, 403, 'recent sign-in'],
  ['a new tablet is locked', async (w) => w.cmd.run(w.tablet, light()), 403, 'locked'],
  ['a locked tablet, set up', async (w) => { await setUp(w); return w.cmd.run(w.tablet, light()); }, 403, 'locked'],
  ['a hold asking for an elevated command', async (w) => {
    await setUp(w, { rights: { lights: true, switches: true } });
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    return w.cmd.run(w.tablet, { command: 'switch.turn_on', entity: 'switch.enabled' });
  }, 403, 'household PIN'],
  ['the unlock PIN asking for an elevated command', async (w) => {
    await setUp(w, { rights: { lights: true, switches: true } });
    await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' });
    return w.cmd.run(w.tablet, { command: 'switch.turn_on', entity: 'switch.enabled' });
  }, 403, 'household PIN'],
  ['a tablet without the category (climate is not in the default rights)', async (w) => {
    await setUp(w);
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    return w.cmd.run(w.tablet, { command: 'climate.set_temperature', entity: 'climate.heat', params: { temperature: 20 } });
  }, 403, 'not allowed'],
  ['the household window after 5 minutes without use', async (w) => {
    await setUp(w, { rights: { lights: true, switches: true } });
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    w.tick(HOUSEHOLD_IDLE_MS + 1);
    return w.cmd.run(w.tablet, { command: 'switch.turn_on', entity: 'switch.enabled' });
  }, 403, 'household PIN'],
  ['locked by a person elsewhere', async (w) => {
    await setUp(w);
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    await w.cmd.lock(w.person, { action: 'lock', device: 'd1' });
    return w.cmd.run(w.tablet, light());
  }, 403, 'locked'],
  ['rights changed while unlocked end the window', async (w) => {
    await setUp(w);
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    await w.cmd.rights(w.fresh(), 'd1', { lights: true, music: true });
    return w.cmd.run(w.tablet, light());
  }, 403, 'locked'],
  ['a tablet changing rights', async (w) => w.cmd.rights(w.tablet, 'd1', { lights: true, switches: true }), 403, 'person'],
  ['rights changed with a sign-in older than 10 minutes', async (w) => w.cmd.rights(w.person, 'd1', { lights: true }), 403, 'recent sign-in'],
  ['a PIN set with a sign-in older than 10 minutes', async (w) => w.cmd.pin(w.person, 'd1', 'household', '222222'), 403, 'recent sign-in'],
  ['a PIN set from a tablet', async (w) => w.cmd.pin(w.tablet, 'd1', 'household', '222222'), 403, 'person'],
  ['both PINs the same', async (w) => { await setUp(w, { householdPin: null }); return w.cmd.pin(w.fresh(), 'd1', 'household', '111111'); }, 400, 'same'],
  ['a PIN that is not 6 digits', async (w) => w.cmd.pin(w.fresh(), 'd1', 'unlock', '12345'), 400, 'PIN'],
  ['the sixth wrong PIN waits', async (w) => {
    await setUp(w);
    for (let i = 0; i < 5; i += 1) await w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' });
    return w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' });
  }, 429, 'wait'],
  ['wrong PINs count across both PINs and across sessions', async (w) => {
    await setUp(w);
    const again = { ...w.tablet, key: 't9' };
    for (let i = 0; i < 3; i += 1) await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' });
    for (let i = 0; i < 2; i += 1) await w.cmd.lock(again, { action: 'unlock', pin: '999999' });
    return w.cmd.lock(again, { action: 'household', pin: '222222' });
  }, 429, 'wait'],
  ['after 20 wrong PINs both are off until a person sets new ones', async (w) => {
    await setUp(w);
    for (let i = 0; i < 20; i += 1) { await w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' }); w.tick(16 * 60_000); }
    return w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' });
  }, 403, 'PIN off'],
  ['unknown command', async (w) => w.cmd.run(w.person, { command: 'light.toggle', entity: 'light.lamp' }), 400, 'unknown'],
  ['a risky command does not exist', async (w) => w.cmd.run(w.person, { command: 'lock.unlock', entity: 'light.lamp' }), 400, 'unknown'],
  ['service on the wrong domain', async (w) => w.cmd.run(w.person, light('switch.enabled')), 400, 'domain'],
  ['a malformed entity id', async (w) => w.cmd.run(w.person, light('light.Lamp; rm')), 400, 'entity'],
  ['an extra JSON property', async (w) => w.cmd.run(w.person, { ...light(), service_data: { entity_id: 'all' } }), 400, 'property'],
  ['an extra parameter', async (w) => w.cmd.run(w.person, light('light.lamp', { brightness_pct: 50, transition: 900 })), 400, 'property'],
  ['a wrong type', async (w) => w.cmd.run(w.person, light('light.lamp', { brightness_pct: '50' })), 400, 'type'],
  ['out of range', async (w) => w.cmd.run(w.person, light('light.lamp', { brightness_pct: 101 })), 400, 'range'],
  ['climate above the entity\'s maximum', async (w) => w.cmd.run(w.person, { command: 'climate.set_temperature', entity: 'climate.heat', params: { temperature: 31 } }), 400, 'range'],
  ['an HVAC mode the entity does not list', async (w) => w.cmd.run(w.person, { command: 'climate.set_hvac_mode', entity: 'climate.heat', params: { hvac_mode: 'cool' } }), 400, 'range'],
  ['brightness on a light that does not dim', async (w) => w.cmd.run(w.person, light('light.onoff', { brightness_pct: 50 })), 400, 'capability'],
  ['an entity that does not exist', async (w) => w.cmd.run(w.person, light('light.nothing')), 409, 'entity'],
  ['a hidden entity', async (w) => w.cmd.run(w.person, light('light.hidden')), 409, 'entity'],
  ['a diagnostic entity', async (w) => w.cmd.run(w.person, light('light.diag')), 409, 'entity'],
  ['an unavailable entity', async (w) => w.cmd.run(w.person, light('light.gone')), 409, 'unavailable'],
  ['a restored entity', async (w) => w.cmd.run(w.person, light('light.restored')), 409, 'unavailable'],
  ['a read-only entity', async (w) => w.cmd.run(w.person, light('light.readonly')), 403, 'read-only'],
  ['a switch not enabled for commands', async (w) => w.cmd.run(w.person, { command: 'switch.turn_on', entity: 'switch.plain' }), 403, 'not enabled'],
  ['a body over 2 KB', async (w) => w.cmd.run(w.person, { ...light(), pad: 'x'.repeat(2100) }), 413, 'large'],
  ['Home Assistant not connected', async (w) => w.cmd.run(w.person, light()), 503, 'Home Assistant', { connected: false }],
  ['a confirmed command without a confirmation', async (w) => w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening' }), 428, 'confirm'],
  ['a confirmation with changed parameters', async (w) => {
    const first = await w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening' });
    return w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening', params: { transition: 1 }, confirm: first.body.confirm });
  }, 400, 'property'],
  ['a confirmation from another session', async (w) => {
    const first = await w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening' });
    return w.cmd.run(w.other, { command: 'scene.turn_on', entity: 'scene.evening', confirm: first.body.confirm });
  }, 403, 'confirm'],
  ['an expired confirmation', async (w) => {
    const first = await w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening' });
    w.tick(31_000);
    return w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening', confirm: first.body.confirm });
  }, 403, 'confirm'],
  ['a confirmation dropped by "stop all commands"', async (w) => {
    const first = await w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening' });
    await w.cmd.stop(w.person);
    await w.cmd.resume(w.fresh());
    return w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening', confirm: first.body.confirm });
  }, 403, 'confirm'],
  ['a second command to one entity within a second', async (w) => { await w.cmd.run(w.person, light()); w.mark(); return w.cmd.run(w.person, light()); }, 429, 'wait'],
  ['a tablet\'s 21st command in a minute', async (w) => {
    await setUp(w);
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    for (let i = 0; i < 20; i += 1) { await w.cmd.run(w.tablet, light()); w.tick(1100); }
    w.mark();
    return w.cmd.run(w.tablet, light());
  }, 429, 'limit'],
];

// What the stub already answers correctly: off is off, no session is no session.
const READY = ['no session', 'commands off in the chart (missing)', 'commands off in the chart (invalid value "true")'];

for (const [name, steps, status, reason, opts] of REFUSED) {
  test(`refused, nothing sent: ${name}`, async () => {
    const w = world(opts);
    try {
      const answer = await steps(w);
      assert.ok(answer && answer.status >= 400, `refused (${answer && answer.status})`);
      assert.equal(w.calls.length, w.marked, 'no service call for the refused request');
      assert.ok(!JSON.stringify(answer.body).match(/scrypt|salt|hash|\b[0-9]{6}\b/i), 'no PIN data in the answer');
    } finally { w.done(); }
  });
  test(`refused for the right reason: ${name}`, { todo: READY.includes(name) ? false : BUILT }, async () => {
    const w = world(opts);
    try {
      const answer = await steps(w);
      assert.equal(answer.status, status);
      assert.match(String(answer.body.error || ''), new RegExp(reason, 'i'));
    } finally { w.done(); }
  });
}

// What is allowed, and exactly what reaches Home Assistant.
test('a person with a 5-day-old session switches a lamp: one call, only validated keys', { todo: BUILT }, async () => {
  const w = world();
  try {
    const answer = await w.cmd.run(w.person, light('light.lamp', { brightness_pct: 40 }));
    assert.equal(answer.status, 200);
    assert.deepEqual(w.calls, [{ domain: 'light', service: 'turn_on', data: { entity_id: 'light.lamp', brightness_pct: 40 } }]);
    assert.ok(['accepted', 'done'].includes(answer.body.outcome), 'never "success" for an accepted call');
  } finally { w.done(); }
});

test('a tablet unlocked by hold sends an everyday command it was given', { todo: BUILT }, async () => {
  const w = world();
  try {
    await setUp(w);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' })).status, 200);
    assert.equal((await w.cmd.run(w.tablet, light())).status, 200);
    assert.equal(w.calls.length, 1);
  } finally { w.done(); }
});

test('the household PIN opens elevated commands and private data, until it falls back', { todo: BUILT }, async () => {
  const w = world();
  try {
    await setUp(w, { rights: { lights: true, switches: true } });
    assert.equal(w.cmd.privateData(w.tablet), false);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' })).status, 200);
    assert.equal(w.cmd.privateData(w.tablet), true);
    assert.equal(w.cmd.privateData(w.tablet2), false, 'per tablet');
    assert.equal((await w.cmd.run(w.tablet, { command: 'switch.turn_on', entity: 'switch.enabled' })).status, 200);
    w.tick(HOUSEHOLD_IDLE_MS + 1);
    assert.equal(w.cmd.privateData(w.tablet), false);
    assert.equal((await w.cmd.run(w.tablet, light())).status, 200, 'falls back to unlocked, not locked');
  } finally { w.done(); }
});

test('a confirmed command: 428 with an id, then once with it; a racing second use is refused', { todo: BUILT }, async () => {
  const w = world();
  try {
    const first = await w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'scene.evening' });
    assert.equal(first.status, 428);
    assert.equal(w.calls.length, 0);
    const req = { command: 'scene.turn_on', entity: 'scene.evening', confirm: first.body.confirm };
    const [a, b] = await Promise.all([w.cmd.run(w.person, req), w.cmd.run(w.person, req)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 403]);
    assert.equal(w.calls.length, 1);
  } finally { w.done(); }
});

test('turning commands back on needs a sign-in within 10 minutes', { todo: BUILT }, async () => {
  const w = world();
  try {
    await w.cmd.stop(w.person);
    assert.equal((await w.cmd.resume(w.fresh())).status, 200);
    w.tick(RECENT_SIGN_IN_MS);
    await w.cmd.stop(w.person);
    assert.equal((await w.cmd.resume({ ...w.fresh(), signedIn: T0 - RECENT_SIGN_IN_MS - 1 })).status, 403);
  } finally { w.done(); }
});

// Private data without the household window: holds already for the parts that exist.
test('private data: a person always, a tablet without the household window never', () => {
  const w = world();
  try {
    assert.equal(w.cmd.privateData(w.person), true);
    assert.equal(w.cmd.privateData(w.tablet), false);
    assert.equal(w.cmd.privateData(null), false);
    const states = { 'light.lamp': {}, 'person.p': {}, 'device_tracker.phone': {}, 'zone.home': {} };
    assert.deepEqual(Object.keys(w.cmd.filterStates(w.tablet, states)), ['light.lamp']);
    assert.deepEqual(Object.keys(w.cmd.filterStates(w.person, states)), Object.keys(states));
  } finally { w.done(); }
});
