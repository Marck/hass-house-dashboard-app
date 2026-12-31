// Step 10 tests first (design: docs/phase-2-architecture.md, step 10), written
// before the commands exist, against app/backend/commands.js.
//
// Every refusal case runs twice: "refused, nothing sent" proves no service call
// is made; "for the right reason" checks the status and reason, so a case
// refused for the wrong reason does not pass unnoticed. Then what is allowed,
// and exactly what reaches Home Assistant.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCommands, MANY_MAX, HOUSEHOLD_IDLE_MS } from '../../app/backend/commands.js';
import { RECENT_SIGN_IN_MS } from '../../app/backend/sessions.js';
import { createDevices, jsonFile } from '../../app/backend/devices.js';

const T0 = Date.UTC(2026, 11, 20, 12, 0, 0);
const DAY = 24 * 3600_000;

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
  'media_player.cast': { s: 'off', a: { supported_features: 16384 | 512 }, lc: 1 },
  'input_boolean.guests': { s: 'off', a: {}, lc: 1 },
  'input_boolean.plain': { s: 'off', a: {}, lc: 1 },
  'scene.evening': { s: 'unknown', a: {}, lc: 1 },
  'script.cinema': { s: 'off', a: {}, lc: 1 },
  'script.report': { s: 'off', a: {}, lc: 1 },
  'light.kitchen': { s: 'on', a: { supported_color_modes: ['brightness'] }, lc: 1 },
  'light.porch': { s: 'on', a: {}, lc: 1 },
  'valve.garden': { s: 'closed', a: {}, lc: 1 },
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
const FAVS = [{ id: 'jazz', name: 'Jazz', url: 'https://radio.example/jazz' }, { id: 'odd', name: 'Odd', url: 'file:///etc/passwd' }];
const HOUSEHOLD = { music: { favs: FAVS }, entities: {
  'input_boolean.guests': { commands: true },
  'light.readonly': { readOnly: true }, 'light.porch': { readOnly: true },
  'switch.enabled': { commands: true }, 'scene.evening': { commands: true }, 'script.cinema': { commands: true }, 'valve.garden': { commands: true },
} };

/** One backend: a fake Home Assistant that records every service call, a clock, callers. */
function world(opts = {}) {
  // 'enabled' in opts: a missing setting is tested as { enabled: undefined }, not the default.
  const enabled = 'enabled' in opts ? opts.enabled : true;
  const connected = opts.connected !== false;
  const dir = mkdtempSync(join(tmpdir(), 'commands-'));
  const calls = [];
  let clock = T0;
  const contexts = new Set();
  const lines = [];
  const ha = {
    connected: () => connected,
    registry: () => REGISTRY,
    entity: (id) => {
      const e = REGISTRY.entities.find((x) => x.id === id);
      return e ? { hidden: e.hidden, category: e.category, disabled: false } : null;
    },
    areaOf: (id) => (opts.areas || {})[id] || null,
    rawState: (id) => w.states[id] || STATES[id] || null,
    onContext: (fn) => { contexts.add(fn); return () => contexts.delete(fn); },
  };
  // The fake call_service: records the call; `w.answer` can change what Home Assistant does.
  const call = async (domain, service, serviceData, entityId) => {
    calls.push({ domain, service, data: { entity_id: entityId, ...serviceData } });
    return w.answer ? w.answer(calls.length) : { context: `ctx${calls.length}` };
  };
  const cmd = createCommands({
    ha, call, household: () => ({ ...HOUSEHOLD, ...(opts.rooms ? { rooms: opts.rooms } : {}) }), store: jsonFile(join(dir, 'commands.json')), enabled, now: () => clock, watering: opts.watering === true,
    settleMs: opts.settleMs || 0, slowMs: opts.slowMs || 300, answerMs: opts.answerMs || 10_000,
    log: { info: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) },
  });
  const w = {
    cmd, calls, dir, lines, marked: 0, answer: null, states: {},
    // Home Assistant tells a state change with this context.
    change: (context) => contexts.forEach((fn) => fn(context)),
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
// Idle 10 minutes, so the household window's own 5 minutes end first.
async function setUp(w, { rights = { lights: true, music: true }, unlockPin = '111111', householdPin = '222222', idle = 10 } = {}) {
  const p = w.fresh();
  await w.cmd.rights(p, 'd1', rights);
  await w.cmd.settings(p, 'd1', { idle });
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
  ['a favourite the household does not have', async (w) => w.cmd.run(w.person, { command: 'media_player.play_favourite', entity: 'media_player.cast', params: { favourite: 'https://evil.example/x' } }), 400, 'out of range'],
  ['a favourite with an address no speaker may get', async (w) => w.cmd.run(w.person, { command: 'media_player.play_favourite', entity: 'media_player.cast', params: { favourite: 'odd' } }), 400, 'out of range'],
  ['a favourite with an address in the request', async (w) => w.cmd.run(w.person, { command: 'media_player.play_favourite', entity: 'media_player.cast', params: { favourite: 'jazz', media_content_id: 'https://evil.example/x' } }), 400, 'unknown property'],
  ['a favourite on a player that cannot start one', async (w) => w.cmd.run(w.person, { command: 'media_player.play_favourite', entity: 'media_player.spk', params: { favourite: 'jazz' } }), 400, 'capability'],
  ['Home Assistant\'s own play_media', async (w) => w.cmd.run(w.person, { command: 'media_player.play_media', entity: 'media_player.cast', params: {} }), 400, 'unknown command'],
  ['a helper nobody chose', async (w) => w.cmd.run(w.person, { command: 'input_boolean.turn_on', entity: 'input_boolean.plain' }), 403, 'not enabled'],
  ['a helper from a tablet without its household window', async (w) => {
    await setUp(w, { rights: { switches: true } });
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    return w.cmd.run(w.tablet, { command: 'input_boolean.turn_on', entity: 'input_boolean.guests' });
  }, 403, 'household PIN'],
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
  test(`refused for the right reason: ${name}`, async () => {
    const w = world(opts);
    try {
      const answer = await steps(w);
      assert.equal(answer.status, status);
      assert.match(String(answer.body.error || ''), new RegExp(reason, 'i'));
    } finally { w.done(); }
  });
}

// What is allowed, and exactly what reaches Home Assistant.
test('a person with a 5-day-old session switches a lamp: one call, only validated keys', async () => {
  const w = world();
  try {
    const answer = await w.cmd.run(w.person, light('light.lamp', { brightness_pct: 40 }));
    assert.equal(answer.status, 200);
    assert.deepEqual(w.calls, [{ domain: 'light', service: 'turn_on', data: { entity_id: 'light.lamp', brightness_pct: 40 } }]);
    assert.ok(['accepted', 'done'].includes(answer.body.outcome), 'never "success" for an accepted call');
  } finally { w.done(); }
});

test('a tablet unlocked by hold sends an everyday command it was given', async () => {
  const w = world();
  try {
    await setUp(w);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' })).status, 200);
    assert.equal((await w.cmd.run(w.tablet, light())).status, 200);
    assert.equal(w.calls.length, 1);
  } finally { w.done(); }
});

test('the household PIN opens elevated commands and private data, until it falls back', async () => {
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

test('a confirmed command: 428 with an id, then once with it; a racing second use is refused', async () => {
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

test('a script: only one a person chose, after a confirmation, without parameters, on a tablet with the PIN', async () => {
  const w = world();
  try {
    const start = (caller, entity, more = {}) => w.cmd.run(caller, { command: 'script.turn_on', entity, ...more });
    assert.match((await start(w.person, 'script.report')).body.error, /not enabled/);
    assert.match((await start(w.person, 'script.cinema', { params: { variables: { entity: 'lock.front' } } })).body.error, /unknown property/);
    assert.match((await w.cmd.run(w.person, { command: 'scene.turn_on', entity: 'script.cinema' })).body.error, /domain differ/);
    const first = await start(w.person, 'script.cinema');
    assert.equal(first.status, 428);
    assert.deepEqual(w.calls, []);
    assert.equal((await start(w.person, 'script.cinema', { confirm: first.body.confirm })).status, 200);
    assert.deepEqual(w.calls, [{ domain: 'script', service: 'turn_on', data: { entity_id: 'script.cinema' } }]);

    await setUp(w, { rights: { lights: true, scenes: true } });
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    assert.match((await start(w.tablet, 'script.cinema')).body.error, /household PIN/);
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    assert.equal((await start(w.tablet, 'script.cinema')).status, 428);
  } finally { w.done(); }
});

test('turning commands back on needs a sign-in within 10 minutes', async () => {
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

// B2: the lock, the PINs, the windows and private data.
test('the household window: private data for that tablet only, until 5 minutes without use, locking or a restart', async () => {
  const w = world();
  try {
    await setUp(w);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' })).status, 200);
    assert.equal(w.cmd.privateData(w.tablet), false, 'a hold opens no private data');
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' })).body.level, 'household');
    assert.equal(w.cmd.privateData(w.tablet), true);
    assert.equal(w.cmd.privateData(w.tablet2), false, 'per tablet');
    w.tick(HOUSEHOLD_IDLE_MS - 1000);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'active' })).body.level, 'household', 'use keeps it open');
    w.tick(HOUSEHOLD_IDLE_MS + 1);
    assert.equal(w.cmd.privateData(w.tablet), false);
    assert.equal(w.cmd.view(w.tablet).body.level, 'unlocked', 'falls back to unlocked, not locked');
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    await w.cmd.lock(w.tablet, { action: 'lock' });
    assert.equal(w.cmd.privateData(w.tablet), false, 'locking ends it');
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    const again = createCommands({ store: jsonFile(join(w.dir, 'commands.json')), enabled: true, now: () => T0 });
    assert.equal(again.privateData(w.tablet), false, 'a restart ends it');
    assert.equal(again.view(w.tablet).body.level, 'locked');
  } finally { w.done(); }
});

test('the unlock PIN and a hold never open private data; the household PIN is optional', async () => {
  const w = world();
  try {
    await setUp(w, { householdPin: null });
    await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' });
    assert.equal(w.cmd.privateData(w.tablet), false);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '111111' })).status, 409, 'no household PIN set');
    assert.equal(w.cmd.privateData(w.tablet), false);
  } finally { w.done(); }
});

test('an idle tablet locks after its idle time, household window included', async () => {
  const w = world();
  try {
    await setUp(w, { idle: 2 });
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    w.tick(2 * 60_000 + 1);
    assert.equal(w.cmd.view(w.tablet).body.level, 'locked');
    assert.equal(w.cmd.privateData(w.tablet), false);
  } finally { w.done(); }
});

test('a tablet set to unlock by PIN refuses a hold; PIN unlock needs an unlock PIN first', async () => {
  const w = world();
  try {
    assert.equal((await w.cmd.settings(w.fresh(), 'd1', { method: 'pin' })).status, 409);
    await setUp(w);
    assert.equal((await w.cmd.settings(w.fresh(), 'd1', { method: 'pin' })).status, 200);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' })).status, 403);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' })).status, 200);
    await w.cmd.pin(w.fresh(), 'd1', 'unlock', null);
    assert.equal(w.cmd.view(w.tablet).body.method, 'hold', 'removing the unlock PIN returns to hold, never to "cannot unlock"');
  } finally { w.done(); }
});

test('wrong PINs: the wait survives a restart, parallel tries count once, and the right PIN resets the count', async () => {
  const w = world();
  try {
    await setUp(w);
    const results = await Promise.all(Array.from({ length: 8 }, () => w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' })));
    assert.equal(results.filter((r) => r.status === 403).length, 1, 'one check at a time per tablet');
    for (let i = 0; i < 4; i += 1) await w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' });
    const again = createCommands({ store: jsonFile(join(w.dir, 'commands.json')), enabled: true, now: () => T0 });
    assert.equal((await again.lock(w.tablet, { action: 'unlock', pin: '111111' })).status, 429, 'kept on disk');
    assert.ok(again.view(w.tablet).body.wait > 0);
    w.tick(31_000);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' })).status, 200);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' })).status, 403, 'counting starts again: no wait');
  } finally { w.done(); }
});

test('a right unlock PIN does not clear wrong household PIN tries', async () => {
  const w = world();
  try {
    await setUp(w);
    for (let i = 0; i < 4; i += 1) await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' });
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' })).status, 200);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' })).status, 403);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' })).status, 429, 'the fifth household miss still starts the wait');
    // The 20-try stop holds too, with the unlock PIN typed between every household guess.
    for (let i = 0; i < 20; i += 1) {
      w.tick(16 * 60_000);
      await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' });
      await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' });
    }
    assert.equal(w.cmd.view(w.tablet).body.pinsOff, true);
    // A right household PIN does clear the count.
    await setUp(w);
    for (let i = 0; i < 4; i += 1) await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' });
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' })).status, 200);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' })).status, 403, 'counting starts again: no wait');
  } finally { w.done(); }
});

test('after the 20-try stop a person sets a new PIN and it works', async () => {
  const w = world();
  try {
    await setUp(w);
    for (let i = 0; i < 20; i += 1) { await w.cmd.lock(w.tablet, { action: 'household', pin: '999999' }); w.tick(16 * 60_000); }
    assert.deepEqual(w.cmd.view(w.tablet).body.pins, { unlock: false, household: false });
    assert.equal(w.cmd.view(w.tablet).body.pinsOff, true);
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' })).status, 200, 'this one unlocks by hold, and keeps doing so: no private data');
    await w.cmd.pin(w.fresh(), 'd1', 'household', '333333');
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '333333' })).status, 200);
  } finally { w.done(); }
});

test('a tablet that unlocks with its PIN stays locked after the 20-try stop, until a person says otherwise', async () => {
  for (const [how, open] of [
    ['a new unlock PIN', async (w) => { await w.cmd.pin(w.fresh(), 'd1', 'unlock', '444444'); return { action: 'unlock', pin: '444444' }; }],
    ['unlocking by hold from now on', async (w) => { await w.cmd.settings(w.fresh(), 'd1', { method: 'hold' }); return { action: 'unlock', method: 'hold' }; }],
  ]) {
    const w = world();
    try {
      await setUp(w);
      await w.cmd.settings(w.fresh(), 'd1', { method: 'pin' });
      for (let i = 0; i < 20; i += 1) { await w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' }); w.tick(16 * 60_000); }
      const seen = w.cmd.view(w.tablet).body;
      assert.deepEqual([seen.pinsOff, seen.method, seen.pins], [true, 'pin', { unlock: false, household: false }]);
      for (const attempt of [{ action: 'unlock', method: 'hold' }, { action: 'unlock', pin: '111111' }, { action: 'household', pin: '222222' }]) {
        assert.equal((await w.cmd.lock(w.tablet, attempt)).status, 403, JSON.stringify(attempt));
      }
      assert.equal(w.cmd.view(w.tablet).body.level, 'locked');
      assert.equal((await w.cmd.lock(w.tablet, await open(w))).status, 200, how);
    } finally { w.done(); }
  }
});

test('a household PIN alone opens a tablet again whose unlock PIN went off', async () => {
  const w = world();
  try {
    await setUp(w);
    await w.cmd.settings(w.fresh(), 'd1', { method: 'pin' });
    for (let i = 0; i < 20; i += 1) { await w.cmd.lock(w.tablet, { action: 'unlock', pin: '999999' }); w.tick(16 * 60_000); }
    await w.cmd.pin(w.fresh(), 'd1', 'household', '333333');
    assert.equal((await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' })).status, 403, 'still not by hold');
    assert.equal((await w.cmd.lock(w.tablet, { action: 'household', pin: '333333' })).status, 200);
  } finally { w.done(); }
});

test('no hash, salt or counter in any answer or on the log', async () => {
  const lines = [];
  const log = { info: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) };
  const dir = mkdtempSync(join(tmpdir(), 'commands-'));
  try {
    let clock = T0;
    const cmd = createCommands({ store: jsonFile(join(dir, 'c.json')), enabled: true, now: () => clock, log });
    const p = { kind: 'person', sub: 'person-sub', signedIn: T0, key: 'k' };
    const t = { kind: 'device', id: 'd1' };
    const answers = [await cmd.pin(p, 'd1', 'unlock', '135790'), await cmd.pin(p, 'd1', 'household', '246802')];
    for (let i = 0; i < 6; i += 1) answers.push(await cmd.lock(t, { action: 'unlock', pin: '000000' }));
    clock += 60_000;
    answers.push(cmd.view(t), cmd.view(p), await cmd.lock(t, { action: 'unlock', pin: '135790' }));
    const out = JSON.stringify(answers) + lines.join('\n');
    const saved = JSON.parse(readFileSync(join(dir, 'c.json'), 'utf8')).tablets.d1;
    for (const secret of ['135790', '246802', '000000', saved.salt, saved.unlock, saved.household, 'person-sub']) assert.ok(!out.includes(secret), 'not in an answer or log line');
    assert.ok(!/failed|waitUntil|salt|hash/.test(out));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a device with chosen rooms switches what is in them, and nothing else', async () => {
  const [inside, outside, loose] = ['light.kitchen', 'light.lamp', 'light.onoff'];
  const rooms = { kitchen: { areas: ['a1'], include: [], exclude: [] }, hall: { areas: ['a2'], include: [], exclude: [] } };
  const w = world({ rooms, areas: { [inside]: 'a1', [outside]: 'a2' } });
  const run = (request) => { w.tick(5_000); return w.cmd.run(w.tablet, request); };
  const on = (entity) => run({ command: 'light.turn_on', entity });
  const allow = async (chosen) => {
    assert.equal((await w.cmd.rooms(w.fresh(), 'd1', chosen)).status, 200);
    await w.cmd.lock(w.tablet, { action: 'unlock', pin: '111111' });
  };
  try {
    await setUp(w, { rights: { lights: true, scenes: true } });
    await allow(['kitchen']);
    assert.deepEqual(w.cmd.view(w.tablet).body.rooms, ['kitchen'], 'the device is told');
    assert.equal((await on(inside)).status, 200);
    for (const id of [outside, loose]) assert.deepEqual([(await on(id)).status, (await on(id)).body.error], [403, 'not allowed on this tablet'], id);
    const both = await run({ command: 'light.turn_on', entities: [inside, outside] });
    assert.deepEqual([both.status, both.body.count, both.body.outcome], [200, 1, 'failed'], 'only its own, and it says so');
    assert.ok(!w.calls.some((c) => [outside, loose].includes(c.data.entity_id)), 'nothing else was sent');
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    assert.equal((await run({ command: 'light.all_off' })).status, 403, 'the whole house is more than its rooms');
    // What a person put in the room or took out of it counts too.
    Object.assign(rooms.kitchen, { include: [loose], exclude: [inside] });
    assert.deepEqual([(await on(loose)).status, (await on(inside)).status], [200, 403]);
    await allow([]);
    assert.equal((await on(loose)).status, 403, 'no room is nothing');
    await allow(['gone', 'constructor']);
    assert.equal((await on(loose)).status, 403);
    await allow(null);
    assert.equal((await on(outside)).status, 200, 'the whole house again');
    w.tick(5_000);
    assert.equal((await w.cmd.run(w.person, { command: 'light.turn_on', entity: outside })).status, 200);
    for (const bad of ['kitchen', ['a b'], [7], Array.from({ length: 101 }, (_, i) => `r${i}`), undefined, {}]) assert.equal((await w.cmd.rooms(w.fresh(), 'd1', bad)).status, 400, JSON.stringify(bad));
    assert.equal((await w.cmd.rooms(w.tablet, 'd1', null)).status, 403, 'a device gives itself nothing');
  } finally { w.done(); }
});

test('only a paired tablet can be changed; rights are known categories with true or false', async () => {
  const w = world();
  const cmd = createCommands({ store: jsonFile(join(w.dir, 'p.json')), enabled: true, devices: () => [{ id: 'd1' }], now: () => T0 });
  try {
    const p = { kind: 'person', sub: 'p', signedIn: T0, key: 'k' };
    assert.equal((await cmd.rights(p, 'd9', { lights: true })).status, 404);
    assert.equal((await cmd.rooms(p, 'd9', null)).status, 404);
    assert.equal((await cmd.lock(p, { action: 'lock', device: 'd9' })).status, 404);
    assert.equal((await cmd.rights(p, 'd1', { doors: true })).status, 400);
    assert.equal((await cmd.rights(p, 'd1', { lights: 'yes' })).status, 400);
    assert.equal((await cmd.rights(p, 'd1', { lights: true, climate: false })).status, 200);
    assert.deepEqual(cmd.view(p).body.tablets.d1.rights, { lights: true });
    assert.deepEqual(Object.keys(cmd.view(p).body.tablets), ['d1']);
  } finally { w.done(); }
});

test('a tablet that is removed takes its settings and PIN hashes along; the others keep theirs', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const dir = mkdtempSync(join(tmpdir(), 'commands-'));
  const file = join(dir, 'c.json');
  let paired = [{ id: 'd1' }, { id: 'd2' }];
  const cmd = createCommands({ store: jsonFile(file), enabled: true, devices: () => paired, now: () => T0, log: { info() {}, warn() {} } });
  const saved = () => Object.keys(JSON.parse(readFileSync(file, 'utf8')).tablets);
  try {
    const p = { kind: 'person', sub: 'p', signedIn: T0, key: 'k' };
    for (const id of ['d1', 'd2']) assert.equal((await cmd.pin(p, id, 'household', '246802')).status, 200);
    cmd.start();
    t.mock.timers.tick(5000);
    assert.deepEqual(saved(), ['d1', 'd2'], 'paired: kept');
    paired = [{ id: 'd2' }];
    t.mock.timers.tick(5000);
    assert.deepEqual(saved(), ['d2']);
  } finally { cmd.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a device list that cannot be read costs no tablet its settings; the next start has them again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const dir = mkdtempSync(join(tmpdir(), 'commands-'));
  const [list, file] = ['devices.json', 'c.json'].map((f) => join(dir, f));
  const quiet = { info() {}, warn() {} };
  const p = { kind: 'person', sub: 'p', signedIn: T0, key: 'k' };
  const boot = () => {
    const devices = createDevices({ store: jsonFile(list, quiet) });
    const cmd = createCommands({ store: jsonFile(file), enabled: true, devices: () => devices.list(), devicesKnown: () => devices.known(), now: () => T0, log: quiet });
    cmd.start();
    return { devices, cmd };
  };
  const saved = () => Object.keys(JSON.parse(readFileSync(file, 'utf8')).tablets);
  try {
    const first = boot();
    const { id } = first.devices.add('T').device;
    assert.equal((await first.cmd.pin(p, id, 'household', '246802')).status, 200);
    first.cmd.close();
    const good = readFileSync(list);
    for (const broken of ['', '{"version":1,"dev', '{}', null]) {
      if (broken === null) rmSync(list); else writeFileSync(list, broken);
      const { cmd, devices } = boot();
      t.mock.timers.tick(15_000);
      cmd.close();
      assert.deepEqual([devices.list().length, saved()], [0, [id]], `kept with ${broken === null ? 'no file' : JSON.stringify(broken)}`);
    }
    writeFileSync(list, good);
    const again = boot();
    t.mock.timers.tick(15_000);
    assert.deepEqual(saved(), [id]);
    again.devices.revoke(id);
    t.mock.timers.tick(5000);
    assert.deepEqual(saved(), [], 'removed for real');
    again.cmd.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('window changes are told to listeners: open, fall back, close', async () => {
  const w = world();
  try {
    await setUp(w);
    const heard = [];
    w.cmd.onWindow((id, lvl) => heard.push(`${id}:${lvl}`));
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    await w.cmd.lock(w.tablet, { action: 'household', pin: '222222' });
    await w.cmd.lock(w.tablet, { action: 'lock' });
    assert.deepEqual(heard, ['d1:unlocked', 'd1:household', 'd1:locked']);
  } finally { w.done(); }
});

// B3: the command module.
test('outcomes: done with a matching state change, unknown without one, failed on an error, unknown without an answer', async () => {
  const w = world({ settleMs: 50, answerMs: 50 });
  try {
    w.answer = (n) => { w.change(`ctx${n}`); return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, light())).body.outcome, 'done', 'the change came before the answer');
    w.tick(1100);
    w.answer = (n) => { setTimeout(() => w.change(`ctx${n}`), 5); return { context: { id: `ctx${n}` } }; };
    assert.equal((await w.cmd.run(w.person, light())).body.outcome, 'done', 'the change came after the answer');
    w.tick(1100);
    w.answer = (n) => { w.change('someone-else'); return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, light())).body.outcome, 'unknown', 'a change with another context never completes it');
    w.tick(1100);
    w.answer = () => { throw new Error('error not_found'); };
    assert.equal((await w.cmd.run(w.person, light())).body.outcome, 'failed');
    w.tick(1100);
    w.answer = () => new Promise(() => {});
    assert.equal((await w.cmd.run(w.person, light())).body.outcome, 'unknown', 'no answer within the time: nothing retried');
    assert.equal(w.calls.length, 5);
  } finally { w.done(); }
});

// As seen in Home Assistant (2026-12-27): a group and its lamps switched in one tap. Home Assistant keeps the last
// context set on a lamp, and the group takes the lamp's, so the group's own call never sees a change of its own.
test('a group switched together with its lamps is done: they are as asked, although one context never comes back', async () => {
  const w = world({ settleMs: 400 });
  const lampsAre = (s) => ['light.lamp', 'light.onoff', 'light.kitchen'].forEach((id) => { w.states[id] = { ...STATES[id], s }; });
  try {
    for (const [command, from, to] of [['light.turn_on', 'off', 'on'], ['light.turn_off', 'on', 'off']]) {
      lampsAre(from);
      const group = w.calls.length + 1; // the first of the three calls
      w.answer = (n) => {
        if (n === group) setTimeout(() => { lampsAre(to); w.change(`ctx${group + 1}`); w.change(`ctx${group + 2}`); }, 30);
        return { context: `ctx${n}` };
      };
      assert.equal((await w.cmd.run(w.person, { command, entities: ['light.lamp', 'light.onoff', 'light.kitchen'] })).body.outcome, 'done', command);
      w.tick(1100);
    }
    // All lights off has the same groups and lamps in it.
    lampsAre('on');
    w.answer = (n) => { setTimeout(() => lampsAre('off'), 30); return { context: `ctx${n}` }; };
    const { body } = await w.cmd.run(w.person, { command: 'light.all_off' });
    assert.equal((await w.cmd.run(w.person, { command: 'light.all_off', confirm: body.confirm })).body.outcome, 'done');
  } finally { w.done(); }
});

test('a light that is not as asked stays unknown: one of several that did nothing, or another brightness', async () => {
  const w = world({ settleMs: 60 });
  const lampAt = (brightness) => { w.states['light.lamp'] = { s: 'on', a: { ...STATES['light.lamp'].a, brightness }, lc: 2 }; };
  try {
    w.answer = (n) => { w.states['light.lamp'] = { ...STATES['light.lamp'], s: 'on' }; return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, { command: 'light.turn_on', entities: ['light.lamp', 'light.onoff'] })).body.outcome, 'unknown', 'light.onoff is still off');
    w.tick(1100);
    lampAt(255);
    w.answer = (n) => ({ context: `ctx${n}` });
    assert.equal((await w.cmd.run(w.person, light('light.lamp', { brightness_pct: 40 }))).body.outcome, 'unknown', 'on, but still at full');
    w.tick(1100);
    w.answer = (n) => { lampAt(100); return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, light('light.lamp', { brightness_pct: 40 }))).body.outcome, 'done', '102 asked, the lamp made 100 of it');
    w.tick(1100);
    lampAt(undefined);
    w.answer = (n) => ({ context: `ctx${n}` });
    assert.equal((await w.cmd.run(w.person, light('light.lamp', { brightness_pct: 40 }))).body.outcome, 'unknown', 'no brightness known');
  } finally { w.done(); }
});

const heatTo = (temperature) => ({ command: 'climate.set_temperature', entity: 'climate.heat', params: { temperature } });
const heatAt = (temperature, s = 'heat') => ({ s, a: { ...STATES['climate.heat'].a, temperature }, lc: 2 });

test('a slow thermostat: done when it is as asked, although the change no longer carries the context', async () => {
  const w = world({ settleMs: 30, slowMs: 2000 });
  try {
    w.states['climate.heat'] = heatAt(20);
    w.answer = (n) => { setTimeout(() => { w.states['climate.heat'] = heatAt(19.5); w.change('another'); }, 120); return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, heatTo(19.5))).body.outcome, 'done', 'after more than settleMs');
    w.tick(1100);
    w.answer = (n) => { setTimeout(() => { w.states['climate.heat'] = heatAt(19.5, 'off'); }, 120); return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, { command: 'climate.set_hvac_mode', entity: 'climate.heat', params: { hvac_mode: 'off' } })).body.outcome, 'done');
    w.tick(1100);
    let early = true;
    w.answer = (n) => {
      setTimeout(() => w.change(`ctx${n}`), 20); // it reports something else first, still at the old target
      setTimeout(() => { early = false; w.states['climate.heat'] = heatAt(21); }, 150);
      return { context: `ctx${n}` };
    };
    assert.equal((await w.cmd.run(w.person, heatTo(21))).body.outcome, 'done');
    assert.equal(early, false, 'not done before the target is there');
  } finally { w.done(); }
});

test('a thermostat that never gets there is unknown, one that made something else of it is done', async () => {
  const w = world({ settleMs: 30, slowMs: 250 });
  try {
    w.states['climate.heat'] = heatAt(20);
    w.answer = (n) => ({ context: `ctx${n}` });
    assert.equal((await w.cmd.run(w.person, heatTo(19.5))).body.outcome, 'unknown');
    w.tick(1100);
    w.answer = (n) => { w.states['climate.heat'] = heatAt(22); w.change(`ctx${n}`); return { context: `ctx${n}` }; };
    assert.equal((await w.cmd.run(w.person, heatTo(21.5))).body.outcome, 'done', 'rounded by the device itself');
  } finally { w.done(); }
});

test('waiting for slow devices holds up nothing: a newer command to the same one, or lamps', async () => {
  const w = world({ settleMs: 30, slowMs: 5000 });
  try {
    w.states['climate.heat'] = heatAt(20);
    w.answer = (n) => ({ context: `ctx${n}` });
    const answered = () => new Promise((r) => setTimeout(r, 20)); // Home Assistant took the call
    const first = w.cmd.run(w.person, heatTo(21));
    await answered();
    assert.equal((await w.cmd.run(w.person, heatTo(21.5))).status, 429, 'still one command a second to an entity');
    w.tick(1100);
    const second = w.cmd.run(w.person, heatTo(21.5));
    assert.equal((await first).body.outcome, 'accepted', 'replaced, so neither done nor unknown');
    await answered();
    w.tick(1100);
    const third = w.cmd.run(w.person, heatTo(22));
    await answered();
    w.tick(1100);
    const fourth = w.cmd.run(w.person, heatTo(22.5));
    await answered();
    const lamps = await Promise.all(['light.lamp', 'light.onoff'].map((id) => w.cmd.run(w.person, light(id))));
    assert.deepEqual(lamps.map((r) => r.status), [200, 200], 'no slot is taken by the thermostat');
    w.states['climate.heat'] = heatAt(22.5);
    assert.deepEqual([(await second).body.outcome, (await third).body.outcome, (await fourth).body.outcome], ['accepted', 'accepted', 'done']);
  } finally { w.done(); }
});

test('only validated keys reach Home Assistant, from the table, with one entity', async () => {
  const w = world();
  try {
    await w.cmd.run(w.person, { command: 'media_player.volume_set', entity: 'media_player.spk', params: { volume_level: 0.3 } });
    await w.cmd.run(w.person, { command: 'climate.set_hvac_mode', entity: 'climate.heat', params: { hvac_mode: 'off' } });
    assert.deepEqual(w.calls, [
      { domain: 'media_player', service: 'volume_set', data: { entity_id: 'media_player.spk', volume_level: 0.3 } },
      { domain: 'climate', service: 'set_hvac_mode', data: { entity_id: 'climate.heat', hvac_mode: 'off' } },
    ]);
    assert.equal((await w.cmd.run(w.person, { command: 'media_player.media_stop', entity: 'media_player.spk' })).status, 400, 'the speaker cannot stop: capability');
  } finally { w.done(); }
});

test('all lights off: confirmed, then one call per light that is on, read-only lights kept', async () => {
  const w = world();
  try {
    const first = await w.cmd.run(w.person, { command: 'light.all_off' });
    assert.equal(first.status, 428);
    const answer = await w.cmd.run(w.person, { command: 'light.all_off', confirm: first.body.confirm });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.count, 1);
    assert.deepEqual(w.calls, [{ domain: 'light', service: 'turn_off', data: { entity_id: 'light.kitchen' } }]);
    assert.equal((await w.cmd.run(w.person, { command: 'light.all_off', entity: 'light.kitchen' })).status, 400, 'no entity for it');
  } finally { w.done(); }
});

const several = (entities, more = {}) => ({ command: 'light.turn_on', entities, ...more });

test('several lights in one tap: sent together, counted once, each checked as if it came alone', async () => {
  const w = world();
  try {
    let open;
    const gate = new Promise((r) => { open = r; });
    w.answer = async (n) => { await gate; return { context: `ctx${n}` }; };
    const running = w.cmd.run(w.person, several(['light.lamp', 'light.onoff', 'light.kitchen']));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(w.calls.map((c) => c.data.entity_id), ['light.lamp', 'light.onoff', 'light.kitchen'], 'none waits for another');
    open();
    assert.deepEqual([(await running).status, (await running).body.count], [200, 3]);
    w.calls.length = 0;
    w.tick(2000);
    const partly = await w.cmd.run(w.person, several(['light.lamp', 'light.readonly', 'light.hidden', 'light.gone', 'light.diag', 'light.missing']));
    assert.deepEqual(w.calls.map((c) => c.data.entity_id), ['light.lamp'], 'only what may be switched');
    assert.deepEqual([partly.status, partly.body.outcome, partly.body.count], [200, 'failed', 1], 'and never called done');
  } finally { w.done(); }
});

test('several lights: every wrong request is refused with nothing sent', async () => {
  const w = world();
  try {
    const wrong = [
      [several([]), 400], [several('light.lamp'), 400], [several(['light.lamp', 'light.lamp']), 400], [several(['light.lamp', 5]), 400],
      [several(['light.lamp', 'switch.enabled']), 400], [several(['light.lamp', 'light.*']), 400],
      [several(Array.from({ length: MANY_MAX + 1 }, (_, i) => `light.l${i}`)), 400],
      [several(['light.lamp'], { entity: 'light.lamp' }), 400], [several(['light.readonly', 'light.porch']), 403],
      [{ command: 'switch.turn_on', entities: ['switch.enabled'] }, 400], [{ command: 'light.all_off', entities: ['light.lamp'] }, 400],
      [{ command: 'media_player.media_play', entities: ['media_player.spk'] }, 400],
    ];
    for (const [request, status] of wrong) assert.equal((await w.cmd.run(w.person, request)).status, status, JSON.stringify(request).slice(0, 90));
    assert.equal(w.calls.length, 0);
    w.answer = () => new Promise(() => {});
    void w.cmd.run(w.person, several(['light.lamp', 'light.onoff']));
    await new Promise((r) => setImmediate(r));
    w.tick(2000);
    assert.equal((await w.cmd.run(w.person, light('light.onoff'))).status, 429, 'each of them is pending');
  } finally { w.done(); }
});

test('several lights from a tablet: not while locked, not without the right, and one tap of its 20 a minute', async () => {
  const w = world();
  try {
    await setUp(w);
    assert.equal((await w.cmd.run(w.tablet, several(['light.lamp', 'light.onoff']))).status, 403, 'locked');
    await w.cmd.lock(w.tablet, { action: 'unlock', method: 'hold' });
    assert.equal((await w.cmd.run(w.tablet, { command: 'climate.set_hvac_mode', entities: ['climate.heat'], params: { hvac_mode: 'off' } })).status, 403, 'no right to climate');
    assert.equal(w.calls.length, 0);
    for (let i = 0; i < 20; i += 1) { assert.equal((await w.cmd.run(w.tablet, several(['light.lamp', 'light.onoff', 'light.kitchen']))).status, 200, `tap ${i + 1}`); w.tick(1100); }
    assert.equal((await w.cmd.run(w.tablet, several(['light.lamp', 'light.onoff']))).status, 429, 'the 21st within a minute');
  } finally { w.done(); }
});

test('watering: refused while off, confirmed and per valve enabled when on', async () => {
  const off = world();
  try {
    assert.equal((await off.cmd.run(off.person, { command: 'valve.open_valve', entity: 'valve.garden' })).status, 403);
    assert.equal(off.calls.length, 0);
  } finally { off.done(); }
  const w = world({ watering: true });
  try {
    const first = await w.cmd.run(w.person, { command: 'valve.open_valve', entity: 'valve.garden' });
    assert.equal(first.status, 428);
    assert.equal((await w.cmd.run(w.person, { command: 'valve.open_valve', entity: 'valve.garden', confirm: first.body.confirm })).status, 200);
    assert.deepEqual(w.calls, [{ domain: 'valve', service: 'open_valve', data: { entity_id: 'valve.garden' } }]);
  } finally { w.done(); }
});

test('limits: 3 in flight, none to an entity while one is pending, a person 60 a minute', async () => {
  const w = world();
  try {
    w.answer = () => new Promise(() => {});
    const hanging = ['light.lamp', 'light.kitchen', 'media_player.spk'].map((id) => w.cmd.run(w.person, id.startsWith('light') ? light(id) : { command: 'media_player.media_pause', entity: id }));
    await new Promise((r) => setImmediate(r));
    assert.equal((await w.cmd.run(w.person, { command: 'climate.set_hvac_mode', entity: 'climate.heat', params: { hvac_mode: 'off' } })).status, 429, 'a fourth at once');
    w.tick(2000);
    assert.equal((await w.cmd.run(w.person, light())).status, 429, 'its entity is still pending');
    assert.equal(w.calls.length, 3);
    void hanging;
  } finally { w.done(); }
  const many = world();
  try {
    let last;
    for (let i = 0; i < 61; i += 1) { last = await many.cmd.run(many.person, light()); many.tick(900 + 200); }
    assert.equal(last.status, 200, 'spread over more than a minute');
    const burst = world();
    try {
      const ids = ['light.lamp', 'light.kitchen'];
      for (let i = 0; i < 60; i += 1) { await burst.cmd.run(burst.person, light(ids[i % 2])); burst.tick(510); }
      assert.equal((await burst.cmd.run(burst.other, light('light.lamp'))).status, 200, 'another person has their own 60');
      burst.tick(510);
      assert.equal((await burst.cmd.run({ ...burst.person, key: 'another-session' }, light('light.kitchen'))).status, 429, 'the same person in another session does not');
    } finally { burst.done(); }
  } finally { many.done(); }
});

test('"stop all commands" while a command is pending: the call already sent stays sent, the next is refused', async () => {
  const w = world();
  try {
    let release;
    w.answer = (n) => new Promise((done) => { release = () => done({ context: `ctx${n}` }); });
    const pending = w.cmd.run(w.person, light());
    await new Promise((r) => setImmediate(r));
    await w.cmd.stop(w.person);
    release();
    assert.equal((await pending).status, 200);
    w.tick(2000);
    assert.equal((await w.cmd.run(w.person, light('light.kitchen'))).status, 503);
    assert.equal(w.calls.length, 1);
  } finally { w.done(); }
});

test('one log line per command and refusal: no entity ids, names or values', async () => {
  const w = world();
  try {
    await w.cmd.run(w.person, light('light.lamp', { brightness_pct: 37 }));
    await w.cmd.run(w.person, light('light.kitchen', { brightness_pct: 101 }));
    await w.cmd.run(w.tablet, light('light.lamp'));
    const out = w.lines.join('\n');
    assert.equal(w.lines.filter((l) => l.startsWith('command:')).length, 3);
    for (const secret of ['light.lamp', 'light.kitchen', '37', '101', 'p1']) assert.ok(!out.includes(secret), 'not on the log');
  } finally { w.done(); }
});

test('a favourite plays the household\'s own address, whatever the browser says; a chosen helper goes on and off', async () => {
  const w = world();
  try {
    assert.equal((await w.cmd.run(w.person, { command: 'media_player.play_favourite', entity: 'media_player.cast', params: { favourite: 'jazz' } })).status, 200);
    assert.equal((await w.cmd.run(w.person, { command: 'input_boolean.turn_on', entity: 'input_boolean.guests' })).status, 200);
    assert.deepEqual(w.calls, [
      { domain: 'media_player', service: 'play_media', data: { entity_id: 'media_player.cast', media_content_type: 'music', media_content_id: 'https://radio.example/jazz', extra: { title: 'Jazz' } } },
      { domain: 'input_boolean', service: 'turn_on', data: { entity_id: 'input_boolean.guests' } },
    ]);
    assert.ok(!w.lines.join('\n').includes('radio.example'), 'the log has no address');
  } finally {
    w.done();
  }
});
