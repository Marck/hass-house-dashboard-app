// Step 10, device commands (design: docs/phase-2-architecture.md, step 10).
// This part keeps each paired tablet's lock, its rights and both PINs, the
// unlock and household windows, "stop all commands", and decides what private
// data a caller may see. run() authorizes a command and then answers 501: the
// command module itself (validation against Home Assistant, confirmations,
// limits, the call) is not built yet, so nothing here sends a service call.
//
// createCommands({ ha, store, enabled, devices, now, log }):
//   ha         privateIds() (the entities that are private data), plus what the command module will use
//   store      jsonFile() for "stopped" and each tablet's lock settings, rights, PIN hashes and failed tries
//   enabled    commands.enabled from the chart: only the boolean true turns commands on
//   devices    () => the paired devices ([{ id }]); a tablet that is not paired cannot be changed
//
// A caller is what auth.session() returns: null, { kind: 'person', sub, signedIn, key }
// or { kind: 'device', id }. Every method that acts answers { status, body }:
//   run(caller, { command, entity, params?, confirm? })
//   lock(caller, { action: 'unlock', method: 'hold' } | { action: 'unlock', pin } | { action: 'household', pin }
//                | { action: 'active' } | { action: 'lock', device? })   a person may lock any tablet (device: its id)
//   rights(caller, deviceId, rights)           a person with a sign-in within 10 minutes
//   pin(caller, deviceId, 'unlock' | 'household', pin or null)   same
//   settings(caller, deviceId, { method, idle })                same
//   stop(caller) / resume(caller)              a person; resume needs a recent sign-in
//   view(caller)                               GET /api/tablet, never with hashes, salts or counters
// privateData(caller) says whether calendar events, people and network data may
// be sent; filterStates(caller, states) leaves out what may not; onWindow(fn)
// calls fn(deviceId, level) when a tablet's window opens, changes or closes.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { PRIVATE_DOMAINS } from './ha.js';

export const RECENT_SIGN_IN_MS = 10 * 60_000;
export const HOUSEHOLD_IDLE_MS = 5 * 60_000;
export const BODY_MAX = 2048;
export const CATEGORIES = Object.freeze(['lights', 'music', 'climate', 'switches', 'scenes', 'watering']);
export const DEFAULT_RIGHTS = Object.freeze({ lights: true, music: true });
export const IDLE_MINUTES = Object.freeze([1, 2, 5, 10]); // as the child lock's own setting (lock.js)
export const PIN_WAIT_AFTER = 5;
export const PIN_STOP_AFTER = 20;
const PIN_WAIT_MS = 30_000;
const PIN_WAIT_MAX_MS = 15 * 60_000;
const SWEEP_MS = 5_000;

// Only these exist; anything else is refused. The command module adds each one's schema (B3).
const EVERYDAY = 'everyday';
const ELEVATED = 'elevated';
export const COMMANDS = Object.freeze({
  'light.turn_on': { category: 'lights', class: EVERYDAY },
  'light.turn_off': { category: 'lights', class: EVERYDAY },
  'media_player.media_play': { category: 'music', class: EVERYDAY },
  'media_player.media_pause': { category: 'music', class: EVERYDAY },
  'media_player.media_next_track': { category: 'music', class: EVERYDAY },
  'media_player.media_previous_track': { category: 'music', class: EVERYDAY },
  'media_player.media_stop': { category: 'music', class: EVERYDAY },
  'media_player.volume_set': { category: 'music', class: EVERYDAY },
  'climate.set_temperature': { category: 'climate', class: EVERYDAY },
  'climate.set_hvac_mode': { category: 'climate', class: EVERYDAY },
  'climate.set_fan_mode': { category: 'climate', class: EVERYDAY },
  'climate.set_preset_mode': { category: 'climate', class: EVERYDAY },
  'switch.turn_on': { category: 'switches', class: ELEVATED },
  'switch.turn_off': { category: 'switches', class: ELEVATED },
  'scene.turn_on': { category: 'scenes', class: ELEVATED, confirm: true },
  'valve.open_valve': { category: 'watering', class: ELEVATED, confirm: true, off: true },
  'valve.close_valve': { category: 'watering', class: ELEVATED, confirm: true, off: true },
});
const REQUEST_KEYS = ['command', 'entity', 'params', 'confirm'];
const ENTITY_ID = /^[a-z_]+\.[a-z0-9_]+$/;

const answer = (status, error) => ({ status, body: { error } });
const OK = Object.freeze({ status: 200, body: { ok: true } });
const NO_SESSION = answer(401, 'sign in');
const ONLY_PERSON = answer(403, 'only a signed-in person can change this');
const NOT_RECENT = answer(403, 'needs a recent sign-in (within 10 minutes)');
const ONLY_TABLET = answer(400, 'only a paired tablet has a lock');
const PINS_OFF = answer(403, 'PIN off until a person sets a new one');
const WAIT = answer(429, 'wait before trying again');

const hashPin = (pin, salt) => new Promise((done, fail) => {
  scrypt(String(pin), Buffer.from(salt, 'hex'), 32, (error, key) => (error ? fail(error) : done(key.toString('hex'))));
});
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const isPin = (pin) => typeof pin === 'string' && /^[0-9]{6}$/.test(pin);
const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/** An opaque id for the log: matching it to a person needs the sessions file. */
const opaqueSub = (sub) => createHash('sha256').update(String(sub)).digest('hex').slice(0, 8);

export function createCommands({ ha = null, store = null, enabled, devices = null, now = Date.now, log = console } = {}) {
  const on = enabled === true;
  const saved = (store && store.read()) || {};
  const data = { stopped: saved.stopped === true, tablets: plain(saved.tablets) ? saved.tablets : {} };
  const windows = new Map(); // device id -> { level: 'unlocked' | 'household', lastUse }, memory only
  const told = new Map(); // device id -> the level onWindow listeners last heard
  const checking = new Set(); // tablets with a PIN check in flight: one at a time
  const listeners = new Set();
  let sweep = null;

  const save = () => store && store.write(data);
  const person = (caller) => Boolean(caller) && caller.kind === 'person';
  const tablet = (caller) => Boolean(caller) && caller.kind === 'device' && typeof caller.id === 'string';
  const recent = (caller) => person(caller) && Number.isFinite(caller.signedIn) && now() - caller.signedIn <= RECENT_SIGN_IN_MS;
  const paired = (id) => typeof id === 'string' && id.length > 0 && id.length <= 64
    && (!devices || devices().some((d) => d.id === id));
  const commandsState = () => {
    if (!on) return 'off';
    return data.stopped ? 'stopped' : 'on';
  };

  /** A tablet's stored settings, with the defaults after pairing: locked, unlock by hold, lights and music. */
  function record(id) {
    const t = plain(data.tablets[id]) ? data.tablets[id] : {};
    return {
      method: t.method === 'pin' ? 'pin' : 'hold',
      idle: IDLE_MINUTES.includes(t.idle) ? t.idle : 2,
      rights: plain(t.rights) ? t.rights : { ...DEFAULT_RIGHTS },
      salt: typeof t.salt === 'string' ? t.salt : null,
      unlock: typeof t.unlock === 'string' ? t.unlock : null,
      household: typeof t.household === 'string' ? t.household : null,
      failed: Number.isInteger(t.failed) && t.failed > 0 ? t.failed : 0,
      waitUntil: Number.isFinite(t.waitUntil) ? t.waitUntil : 0,
      pinsOff: t.pinsOff === true,
    };
  }
  const keep = (id, changes) => {
    data.tablets[id] = { ...(plain(data.tablets[id]) ? data.tablets[id] : {}), ...changes };
    save();
  };

  /** The level of a tablet's window now: locked, unlocked or household. Anything uncertain is locked. */
  function level(id) {
    const w = windows.get(id);
    if (!w) return 'locked';
    const idle = now() - w.lastUse;
    if (!(idle >= 0) || idle > record(id).idle * 60_000) {
      windows.delete(id);
      return 'locked';
    }
    if (w.level === 'household' && idle > HOUSEHOLD_IDLE_MS) w.level = 'unlocked';
    return w.level;
  }
  function tell(id) {
    const current = level(id);
    if ((told.get(id) || 'locked') === current) return;
    if (current === 'locked') told.delete(id);
    else told.set(id, current);
    listeners.forEach((fn) => fn(id, current));
  }
  function open(id, to) {
    const stays = level(id) === 'household';
    windows.set(id, { level: stays ? 'household' : to, lastUse: now() });
    tell(id);
  }
  function end(id) {
    windows.delete(id);
    tell(id);
  }
  const use = (id) => {
    if (level(id) !== 'locked') windows.get(id).lastUse = now();
  };

  /** Checks a PIN against one of the tablet's two; wrong tries count across both, on disk. Null when right. */
  async function checkPin(id, which, pin) {
    const t = record(id);
    if (t.pinsOff) return PINS_OFF;
    if (!t[which] || !t.salt) return answer(409, `no ${which} PIN set`);
    if (now() < t.waitUntil || checking.has(id)) return WAIT;
    checking.add(id);
    let right;
    try {
      right = isPin(pin) && same(await hashPin(pin, t.salt), t[which]);
    } finally {
      checking.delete(id);
    }
    const fresh = record(id); // a person may have changed it while the hash ran
    if (fresh.salt !== t.salt || fresh[which] !== t[which] || fresh.pinsOff) return answer(409, 'the PIN changed');
    if (right) {
      keep(id, { failed: 0, waitUntil: 0 });
      return null;
    }
    const failed = fresh.failed + 1;
    if (failed >= PIN_STOP_AFTER) {
      keep(id, { failed: 0, waitUntil: 0, unlock: null, household: null, pinsOff: true, method: 'hold' });
      end(id);
      log.warn(`lock: tablet ${id} PINs off after too many wrong tries`);
      return PINS_OFF;
    }
    const wait = failed >= PIN_WAIT_AFTER ? Math.min(PIN_WAIT_MS * 2 ** (failed - PIN_WAIT_AFTER), PIN_WAIT_MAX_MS) : 0;
    keep(id, { failed, waitUntil: wait ? now() + wait : 0 });
    log.info(`lock: tablet ${id} wrong PIN`);
    return answer(403, 'wrong PIN');
  }

  /** What every person-only change of a tablet checks first. Null when allowed. */
  function personChange(caller, deviceId) {
    if (!caller) return NO_SESSION;
    if (!person(caller)) return ONLY_PERSON;
    if (!recent(caller)) return NOT_RECENT;
    if (!paired(deviceId)) return answer(404, 'no such tablet');
    return null;
  }

  /** A person always; a tablet only while its household window is open. */
  const privateData = (caller) => person(caller) || (tablet(caller) && level(caller.id) === 'household');
  function isPrivate(id) {
    const ids = ha && typeof ha.privateIds === 'function' ? ha.privateIds() : null;
    return PRIVATE_DOMAINS.includes(String(id).split('.')[0]) || Boolean(ids && ids.has(id));
  }

  return {
    on: () => on,
    privateData,
    isPrivate,

    /** Authorizes a command. The command module (B3) validates and sends it; until then: 501. */
    async run(caller, request) {
      if (!caller) return NO_SESSION;
      if (!person(caller) && !tablet(caller)) return NO_SESSION;
      if (!on) return answer(503, 'commands are off');
      if (data.stopped) return answer(503, 'commands are stopped');
      let size;
      try {
        size = Buffer.byteLength(JSON.stringify(request) || '');
      } catch {
        return answer(400, 'not JSON');
      }
      if (size > BODY_MAX) return answer(413, 'request too large');
      if (!plain(request)) return answer(400, 'not a command');
      if (Object.keys(request).some((key) => !REQUEST_KEYS.includes(key))) return answer(400, 'unknown property');
      const spec = typeof request.command === 'string' && Object.hasOwn(COMMANDS, request.command) ? COMMANDS[request.command] : null;
      if (!spec) return answer(400, 'unknown command');
      if (typeof request.entity !== 'string' || !ENTITY_ID.test(request.entity)) return answer(400, 'not an entity id');
      if (request.entity.split('.')[0] !== request.command.split('.')[0]) return answer(400, 'command and entity domain differ');
      if (tablet(caller)) {
        const lvl = level(caller.id);
        if (lvl === 'locked') return answer(403, 'locked');
        if (record(caller.id).rights[spec.category] !== true) return answer(403, 'not allowed on this tablet');
        if (spec.class === ELEVATED && lvl !== 'household') return answer(403, 'household PIN needed');
        use(caller.id);
      }
      return answer(501, 'the command module is not built yet');
    },

    async lock(caller, request) {
      if (!caller) return NO_SESSION;
      const req = plain(request) ? request : {};
      if (person(caller)) {
        if (req.action !== 'lock') return ONLY_TABLET;
        if (!paired(req.device)) return answer(404, 'no such tablet');
        end(req.device);
        log.info(`lock: tablet ${req.device} locked by person ${opaqueSub(caller.sub)}`);
        return OK;
      }
      if (!tablet(caller)) return NO_SESSION;
      const { id } = caller;
      const levelNow = () => ({ status: 200, body: { level: level(id) } });
      const keys = Object.keys(req).sort().join(',');
      if (req.action === 'lock' && keys === 'action') {
        end(id);
        return levelNow();
      }
      if (req.action === 'active' && keys === 'action') {
        use(id);
        return levelNow();
      }
      if (req.action === 'unlock' && req.method === 'hold' && keys === 'action,method') {
        if (record(id).method !== 'hold') return answer(403, 'this tablet unlocks with its PIN');
        open(id, 'unlocked');
        log.info(`lock: tablet ${id} unlocked by hold`);
        return levelNow();
      }
      if ((req.action === 'unlock' || req.action === 'household') && keys === 'action,pin') {
        const refused = await checkPin(id, req.action, req.pin);
        if (refused) return refused;
        open(id, req.action === 'unlock' ? 'unlocked' : 'household');
        log.info(`lock: tablet ${id} ${req.action === 'unlock' ? 'unlocked by PIN' : 'household window opened'}`);
        return levelNow();
      }
      return answer(400, 'unknown lock action');
    },

    async rights(caller, deviceId, rights) {
      const refused = personChange(caller, deviceId);
      if (refused) return refused;
      if (!plain(rights) || Object.keys(rights).some((k) => !CATEGORIES.includes(k) || typeof rights[k] !== 'boolean')) {
        return answer(400, 'rights are categories with true or false');
      }
      keep(deviceId, { rights: Object.fromEntries(CATEGORIES.filter((k) => rights[k] === true).map((k) => [k, true])) });
      end(deviceId);
      log.info(`rights: tablet ${deviceId} changed by person ${opaqueSub(caller.sub)}`);
      return OK;
    },

    async pin(caller, deviceId, which, pin) {
      const refused = personChange(caller, deviceId);
      if (refused) return refused;
      if (!['unlock', 'household'].includes(which)) return answer(400, 'unlock or household');
      if (pin !== null && !isPin(pin)) return answer(400, 'a PIN is 6 digits');
      const salt = record(deviceId).salt || randomBytes(16).toString('hex');
      const hash = pin === null ? null : await hashPin(pin, salt);
      const t = record(deviceId); // read again: another change may have landed while the hash ran
      if (t.salt && t.salt !== salt) return answer(409, 'the PIN changed');
      if (hash && same(hash, t[which === 'unlock' ? 'household' : 'unlock'])) return answer(400, 'the two PINs cannot be the same');
      const changes = { salt, [which]: hash, failed: 0, waitUntil: 0, pinsOff: false };
      if (which === 'unlock' && hash === null) changes.method = 'hold';
      keep(deviceId, changes);
      end(deviceId);
      log.info(`pin: tablet ${deviceId} ${which} PIN ${hash ? 'set' : 'removed'} by person ${opaqueSub(caller.sub)}`);
      return OK;
    },

    async settings(caller, deviceId, changes) {
      const refused = personChange(caller, deviceId);
      if (refused) return refused;
      if (!plain(changes) || Object.keys(changes).some((k) => !['method', 'idle'].includes(k))) return answer(400, 'unknown property');
      if ('method' in changes && !['hold', 'pin'].includes(changes.method)) return answer(400, 'hold or pin');
      if ('idle' in changes && !IDLE_MINUTES.includes(changes.idle)) return answer(400, 'idle minutes');
      if (changes.method === 'pin' && !record(deviceId).unlock) return answer(409, 'set an unlock PIN first');
      keep(deviceId, { ...changes });
      end(deviceId);
      log.info(`lock: tablet ${deviceId} settings changed by person ${opaqueSub(caller.sub)}`);
      return OK;
    },

    async stop(caller) {
      if (!caller) return NO_SESSION;
      if (!person(caller)) return ONLY_PERSON;
      data.stopped = true;
      save();
      [...windows.keys()].forEach(end);
      log.warn(`commands: stopped by person ${opaqueSub(caller.sub)}`);
      return OK;
    },

    async resume(caller) {
      if (!caller) return NO_SESSION;
      if (!person(caller)) return ONLY_PERSON;
      if (!recent(caller)) return NOT_RECENT;
      data.stopped = false;
      save();
      log.warn(`commands: turned back on by person ${opaqueSub(caller.sub)}`);
      return OK;
    },

    view(caller) {
      const settingsOf = (id) => {
        const t = record(id);
        return {
          level: level(id), method: t.method, idle: t.idle, rights: { ...t.rights },
          pins: { unlock: Boolean(t.unlock), household: Boolean(t.household) }, pinsOff: t.pinsOff,
        };
      };
      if (tablet(caller)) {
        const wait = Math.max(0, Math.ceil((record(caller.id).waitUntil - now()) / 1000));
        return { status: 200, body: { commands: commandsState(), ...settingsOf(caller.id), wait } };
      }
      if (!person(caller)) return NO_SESSION;
      const ids = devices ? devices().map((d) => d.id) : Object.keys(data.tablets);
      const tablets = Object.fromEntries(ids.map((id) => [id, settingsOf(id)]));
      return { status: 200, body: { commands: commandsState(), recent: recent(caller), tablets } };
    },

    filterStates(caller, states) {
      if (privateData(caller)) return states;
      const out = {};
      Object.keys(states).forEach((id) => { if (!isPrivate(id)) out[id] = states[id]; });
      return out;
    },

    onWindow(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** Tells onWindow listeners about windows that ended or fell back by time. */
    start() {
      if (sweep) return;
      sweep = setInterval(() => { new Set([...windows.keys(), ...told.keys()]).forEach(tell); }, SWEEP_MS);
      if (sweep.unref) sweep.unref();
    },
    close() {
      clearInterval(sweep);
      sweep = null;
    },
  };
}
