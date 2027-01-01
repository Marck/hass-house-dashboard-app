// Step 10, device commands (design: docs/phase-2-architecture.md, step 10).
// It keeps each paired tablet's lock, its rights and both PINs, the unlock and
// household windows, "stop all commands", and decides what private data a
// caller may see. run() is the only way to a service call: it authorizes,
// validates against a fixed table, checks the entity again against Home
// Assistant and the household's configuration, asks for a confirmation where
// the table says so, applies the limits and sends one call_service with only
// validated values. Commands are off unless the chart says exactly true.
//
// createCommands({ ha, household, call, store, enabled, only, devices, watering, now, log }):
//   ha         connected(), entity(id), rawState(id), registry(), onContext(fn), privateIds(),
//              privateParts()
//   household  () => the household configuration (entity options readOnly and commands)
//   call       (domain, service, serviceData, entityId) => { context }: ha.serviceCaller(), used here only
//   watering   valves stay refused unless true (no watering device yet; tests only)
//   store      jsonFile() for "stopped" and each tablet's lock settings, rights, PIN hashes and failed tries
//   enabled    commands.enabled from the chart: only the boolean true turns commands on
//   only       a Set with the ids that may be switched, or null for every one (openedEntities)
//   devices    () => the paired devices ([{ id }]); a tablet that is not paired cannot be changed
//   devicesKnown  () => false while that list could not be read: nobody's settings are cleaned up then
//
// A caller is what auth.session() returns: null, { kind: 'person', sub, signedIn, key }
// or { kind: 'device', id }. Every method that acts answers { status, body }:
//   run(caller, { command, entity, params?, confirm? })
//   run(caller, { command, entities: [id, ...], params? })   one tap for several devices, `many` commands only
//   lock(caller, { action: 'unlock', method: 'hold' } | { action: 'unlock', pin } | { action: 'household', pin }
//                | { action: 'active' } | { action: 'lock', device? })   a person may lock any tablet (device: its id)
//   rights(caller, deviceId, rights)           a person with a sign-in within 10 minutes
//   rooms(caller, deviceId, rooms)             the same: the rooms it may use, or null for the whole house
//   pin(caller, deviceId, 'unlock' | 'household', pin or null)   same
//   settings(caller, deviceId, { method, idle })                same
//   stop(caller) / resume(caller)              a person; resume needs a recent sign-in
//   view(caller)                               GET /api/tablet, never with hashes, salts or counters
// privateData(caller) says whether calendar events, people and network data may
// be sent; filterStates(caller, states) leaves out what may not; onWindow(fn)
// calls fn(deviceId, level) when a tablet's window opens, changes or closes.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { PRIVATE_DOMAINS } from './ha.js';
import { inRoom } from '../frontend/js/place.js';
import { opaqueSub, signedInRecently } from './sessions.js';

export const HOUSEHOLD_IDLE_MS = 5 * 60_000;
export const BODY_MAX = 2048;
export const MANY_MAX = 30; // devices in one tap
export const CATEGORIES = Object.freeze(['lights', 'music', 'climate', 'switches', 'scenes', 'watering']);
export const DEFAULT_RIGHTS = Object.freeze({ lights: true, music: true });
export const IDLE_MINUTES = Object.freeze([1, 2, 5, 10]); // as the child lock's own setting (lock.js)
export const PIN_WAIT_AFTER = 5;
const ROOMS_MAX = 100;
const ROOM_ID = /^[\w-]{1,64}$/;
export const PIN_STOP_AFTER = 20;
const PIN_WAIT_MS = 30_000;
const PIN_WAIT_MAX_MS = 15 * 60_000;
const SWEEP_MS = 5_000;
const CONFIRM_MS = 30_000;
// Refused rather than queued (design, Limits).
// What a person may make visible to guests. People, phones and the network map never.
export const EXEMPT_DOMAINS = Object.freeze(['camera', 'alarm_control_panel', 'lock']);
export const LIMITS = Object.freeze({ tablet: 20, person: 60, total: 120, inFlight: 3, perEntityMs: 1000 });
const ANSWER_MS = 10_000; // no answer from Home Assistant: unknown
const SETTLE_MS = 5_000; // a state change with the call's context within this: done
const SLOW_MS = 15_000; // the same for heating and air conditioning, by the state itself
const LOOK_MS = 200;
const BRIGHTNESS_OFF = 4; // of 255: a lamp rounds to its own steps

// Media player features (Home Assistant's MediaPlayerEntityFeature).
const FEATURE = { PAUSE: 1, VOLUME_SET: 4, PREVIOUS: 16, NEXT: 32, PLAY_MEDIA: 512, STOP: 4096, PLAY: 16384 };
const supports = (bit) => (st) => ((Number(st.a && st.a.supported_features) || 0) & bit) === bit;
const dims = (st) => {
  const modes = st.a && st.a.supported_color_modes;
  return Array.isArray(modes) && modes.some((m) => m !== 'onoff');
};
const listOf = (key) => (st) => (Array.isArray(st.a && st.a[key]) ? st.a[key] : []);
const bound = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Only these exist; anything else is refused. The command module adds each one's schema (B3).
const EVERYDAY = 'everyday';
const ELEVATED = 'elevated';
// params: each allowed key with its type, bounds or list; needs: a capability the entity must have now;
// reached: whether the entity is as asked. For a light that is done too, next to a change with the call's context:
// a lamp that is commanded together with its group reports only one of the two contexts.
// slow: only `reached` counts, and it gets longer (heating and air conditioning).
// many: one request may name several entities, each checked as if it came alone.
// enable: the household must have enabled the entity for commands; group: no entity, every one of a domain.
// service, data: Home Assistant's service when it has another name, and what it is sent, made from the household's
// configuration: null when what the browser named is not in it.
const media = (bit) => ({ category: 'music', class: EVERYDAY, needs: supports(bit), params: {} });
const lamp = (on) => (params, st) => st.s === (on ? 'on' : 'off')
  && (!on || params.brightness_pct === undefined || Math.abs(Number(st.a && st.a.brightness) - params.brightness_pct * 2.55) <= BRIGHTNESS_OFF);
const mode = (key, list, more = {}) => ({ ...more, slow: true, category: 'climate', class: EVERYDAY, params: { [key]: { type: 'string', required: true, oneOf: listOf(list) } },
  reached: (params, st) => (key === 'hvac_mode' ? st.s : st.a && st.a[key]) === params[key] });
/** An address a speaker can fetch by itself, or one of Home Assistant's own media sources (a radio station). */
export const isMediaAddress = (text) => {
  if (typeof text !== 'string' || text.length > 500 || /[^!-~]/.test(text)) return false;
  if (/^media-source:\/\/[a-z0-9_]+\/./.test(text)) return true;
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    return false;
  }
};
/** What Home Assistant needs to play one of the household's favourites, or null when it is none. */
function favouriteData({ favourite }, config) {
  const favs = config && config.music && Array.isArray(config.music.favs) ? config.music.favs : [];
  const fav = favs.find((f) => f && f.id === favourite);
  return fav && isMediaAddress(fav.url) ? { media_content_type: 'music', media_content_id: fav.url, extra: { title: String(fav.name || '').slice(0, 40) } } : null;
}
export const COMMANDS = Object.freeze({
  'light.turn_on': { category: 'lights', class: EVERYDAY, many: true, reached: lamp(true), params: { brightness_pct: { type: 'integer', min: 1, max: 100, needs: dims } } },
  'light.turn_off': { category: 'lights', class: EVERYDAY, many: true, reached: lamp(false), params: {} },
  'light.all_off': { category: 'lights', class: ELEVATED, confirm: true, group: 'light', reached: lamp(false), params: {} },
  'media_player.media_play': media(FEATURE.PLAY),
  'media_player.media_pause': media(FEATURE.PAUSE),
  'media_player.media_next_track': media(FEATURE.NEXT),
  'media_player.media_previous_track': media(FEATURE.PREVIOUS),
  'media_player.media_stop': media(FEATURE.STOP),
  'media_player.volume_set': { ...media(FEATURE.VOLUME_SET), params: { volume_level: { type: 'number', min: 0, max: 1, required: true } } },
  // The browser names a favourite; the address is the household's and never comes from a request.
  'media_player.play_favourite': { ...media(FEATURE.PLAY_MEDIA), service: 'play_media', data: favouriteData, params: { favourite: { type: 'string', required: true } } },
  'climate.set_temperature': {
    category: 'climate', class: EVERYDAY, slow: true,
    reached: (params, st) => Boolean(st.a) && Math.abs(st.a.temperature - params.temperature) < 0.01,
    params: { temperature: { type: 'number', required: true, range: (st) => [bound(st.a && st.a.min_temp), bound(st.a && st.a.max_temp)] } },
  },
  'climate.set_hvac_mode': mode('hvac_mode', 'hvac_modes', { many: true }),
  'climate.set_fan_mode': mode('fan_mode', 'fan_modes'),
  'climate.set_preset_mode': mode('preset_mode', 'preset_modes'),
  'switch.turn_on': { category: 'switches', class: ELEVATED, enable: true, params: {} },
  'switch.turn_off': { category: 'switches', class: ELEVATED, enable: true, params: {} },
  // An on/off helper does whatever the household's automations make of it: only one a person chose.
  'input_boolean.turn_on': { category: 'switches', class: ELEVATED, enable: true, params: {} },
  'input_boolean.turn_off': { category: 'switches', class: ELEVATED, enable: true, params: {} },
  'scene.turn_on': { category: 'scenes', class: ELEVATED, confirm: true, enable: true, params: {} },
  // Answers once the script runs, not when it is finished. It can do anything in Home Assistant, also what has no
  // command here (locks, alarms, covers): only a script a person chose, without parameters.
  'script.turn_on': { category: 'scenes', class: ELEVATED, confirm: true, enable: true, params: {} },
  // Watering (design): built and tested against the fake Home Assistant, off until a device exists.
  'valve.open_valve': { category: 'watering', class: ELEVATED, confirm: true, enable: true, off: true, params: {} },
  'valve.close_valve': { category: 'watering', class: ELEVATED, confirm: true, enable: true, off: true, params: {} },
});

/** The parameters checked without the entity: known keys, exact types, fixed bounds. An answer when refused. */
function checkParams(spec, params) {
  if (params !== undefined && !plain(params)) return answer(400, 'wrong type');
  const given = params || {};
  if (Object.keys(given).some((k) => !Object.hasOwn(spec.params, k))) return answer(400, 'unknown property');
  for (const [key, rule] of Object.entries(spec.params)) {
    if (!(key in given)) {
      if (rule.required) return answer(400, 'missing value');
      continue;
    }
    const v = given[key];
    const typed = (rule.type === 'integer' && Number.isInteger(v)) || (rule.type === 'number' && typeof v === 'number' && Number.isFinite(v))
      || (rule.type === 'string' && typeof v === 'string' && v.length > 0 && v.length <= 64);
    if (!typed) return answer(400, 'wrong type');
    if ((rule.min !== undefined && v < rule.min) || (rule.max !== undefined && v > rule.max)) return answer(400, 'out of range');
  }
  return null;
}

/** The parameters checked against the entity's state now: capability, its own range and lists. */
function checkAgainst(spec, params, st) {
  if (spec.needs && !spec.needs(st)) return answer(400, 'capability not supported');
  for (const [key, rule] of Object.entries(spec.params)) {
    if (!(key in params)) continue;
    const v = params[key];
    if (rule.needs && !rule.needs(st)) return answer(400, 'capability not supported');
    if (rule.range) {
      const [min, max] = rule.range(st);
      if (min === null || max === null || v < min || v > max) return answer(400, 'out of range');
    }
    if (rule.oneOf && !rule.oneOf(st).includes(v)) return answer(400, 'out of range');
  }
  return null;
}
/**
 * Which entities may be switched at all, from COMMANDS_ENTITIES: "*" is every one (null), otherwise
 * only the listed ids. Anything else, also nothing, opens none: turning commands on is not enough.
 */
export function openedEntities(text) {
  const list = String(text || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (list.length === 1 && list[0] === '*') return null;
  return new Set(list.every((id) => ENTITY_ID.test(id)) ? list : []);
}
const REQUEST_KEYS = ['command', 'entity', 'entities', 'params', 'confirm'];
const ENTITY_ID = /^[a-z_]+\.[a-z0-9_]+$/;

const answer = (status, error) => ({ status, body: { error } });
const OK = Object.freeze({ status: 200, body: { ok: true } });
const NO_SESSION = answer(401, 'sign in');
const ONLY_PERSON = answer(403, 'only a signed-in person can change this');
const NOT_RECENT = answer(403, 'needs a recent sign-in (within 10 minutes)');
const ONLY_TABLET = answer(400, 'only a paired tablet has a lock');
const PINS_OFF = answer(403, 'PIN off until a person sets a new one');
const WAIT = answer(429, 'wait before trying again');
const NOT_OPENED = answer(403, 'entity not opened for commands yet');

const hashPin = (pin, salt) => new Promise((done, fail) => {
  scrypt(String(pin), Buffer.from(salt, 'hex'), 32, (error, key) => (error ? fail(error) : done(key.toString('hex'))));
});
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const isPin = (pin) => typeof pin === 'string' && /^[0-9]{6}$/.test(pin);
const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/** An opaque id for the log: matching it to a person needs the sessions file. */

export function createCommands({
  ha = null, household = () => ({}), call = null, store = null, enabled, only = null, devices = null, devicesKnown = () => true, watering = false,
  settleMs = SETTLE_MS, slowMs = SLOW_MS, answerMs = ANSWER_MS, now = Date.now, log = console,
} = {}) {
  const on = enabled === true;
  const saved = (store && store.read()) || {};
  const data = { stopped: saved.stopped === true, tablets: plain(saved.tablets) ? saved.tablets : {} };
  const windows = new Map(); // device id -> { level: 'unlocked' | 'household', lastUse }, memory only
  const told = new Map(); // device id -> the level onWindow listeners last heard
  const checking = new Set(); // tablets with a PIN check in flight: one at a time
  const listeners = new Set();
  let sweep = null;
  const confirmations = new Map(); // id -> { who, command, entity, params, class, expires }, memory only
  const hits = new Map(); // actor -> times of its commands in the last minute
  let totalHits = [];
  let inFlight = 0;
  const entityAt = new Map(); // entity -> time of its last command
  const pendingEntities = new Set();
  const waiters = new Map(); // context id -> resolve, for "done"
  const settling = new Map(); // entity -> ends the wait for its last command
  const seen = new Map(); // context id -> time, state changes that came before the call's answer
  if (ha && typeof ha.onContext === 'function') {
    ha.onContext((context) => {
      const resolve = waiters.get(context);
      if (resolve) {
        waiters.delete(context);
        resolve();
        return;
      }
      seen.set(context, now());
      if (seen.size > 500) seen.delete(seen.keys().next().value);
    });
  }

  const save = () => store && store.write(data);
  const person = (caller) => Boolean(caller) && caller.kind === 'person';
  const tablet = (caller) => Boolean(caller) && caller.kind === 'device' && typeof caller.id === 'string';
  const recent = (caller) => signedInRecently(caller, now());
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
      rooms: Array.isArray(t.rooms) ? t.rooms : null, // null: the whole house
      salt: typeof t.salt === 'string' ? t.salt : null,
      unlock: typeof t.unlock === 'string' ? t.unlock : null,
      household: typeof t.household === 'string' ? t.household : null,
      failed: Number.isInteger(t.failed) && t.failed > 0 ? t.failed : 0,
      // The part of `failed` that were household PIN tries: a right unlock PIN does not clear those.
      failedHousehold: Number.isInteger(t.failedHousehold) && t.failedHousehold > 0 ? Math.min(t.failedHousehold, t.failed) : 0,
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
  /** Drops the confirmations of one caller (a tablet's window ended) or all of them. */
  function dropConfirmations(who = null) {
    for (const [key, c] of confirmations) if (!who || c.who === who) confirmations.delete(key);
  }
  function end(id) {
    windows.delete(id);
    dropConfirmations(`d:${id}`);
    tell(id);
  }
  const use = (id) => {
    if (level(id) !== 'locked') windows.get(id).lastUse = now();
  };
  /**
   * A tablet that is no longer paired takes its settings and PIN hashes along: its id never comes back.
   * Not when the list of devices could not be read: the next start may read it, and then they are needed.
   */
  function dropUnpaired() {
    if (!devices || !devicesKnown()) return;
    const ids = new Set(devices().map((d) => d.id));
    const gone = Object.keys(data.tablets).filter((id) => !ids.has(id));
    if (!gone.length) return;
    gone.forEach((id) => { delete data.tablets[id]; end(id); });
    save();
  }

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
      // The unlock PIN is known to guests, so it only clears its own wrong tries; the household PIN clears all.
      if (which === 'household') keep(id, { failed: 0, failedHousehold: 0, waitUntil: 0 });
      else keep(id, { failed: fresh.failedHousehold, waitUntil: fresh.failedHousehold ? fresh.waitUntil : 0 });
      return null;
    }
    const failed = fresh.failed + 1;
    const failedHousehold = fresh.failedHousehold + (which === 'household' ? 1 : 0);
    if (failed >= PIN_STOP_AFTER) {
      // How it unlocks stays as a person chose it: a tablet with an unlock PIN now stays locked until it gets a new one.
      keep(id, { failed: 0, failedHousehold: 0, waitUntil: 0, unlock: null, household: null, pinsOff: true });
      end(id);
      log.warn(`lock: tablet ${id} PINs off after too many wrong tries`);
      return PINS_OFF;
    }
    const wait = failed >= PIN_WAIT_AFTER ? Math.min(PIN_WAIT_MS * 2 ** (failed - PIN_WAIT_AFTER), PIN_WAIT_MAX_MS) : 0;
    keep(id, { failed, failedHousehold, waitUntil: wait ? now() + wait : 0 });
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
  /** The private entities a person made visible to guests: cameras, alarm panels and locks (room settings), with their parts, and scripts with a button. */
  function exempt() {
    const options = (household() || {}).entities;
    if (!options || typeof options !== 'object') return new Set();
    const chosen = (id, o) => (id.startsWith('script.') ? o.commands === true : EXEMPT_DOMAINS.includes(id.split('.')[0]) && o.guest === true);
    const ids = new Set(Object.keys(options).filter((id) => options[id] && typeof options[id] === 'object' && chosen(id, options[id])));
    // Its detections and settings come along, when everything they belong to is visible.
    const parts = ha && typeof ha.privateParts === 'function' ? ha.privateParts() : new Map();
    parts.forEach((owners, id) => { if (owners.every((o) => ids.has(o))) ids.add(id); });
    return ids;
  }
  function isPrivate(id) {
    const ids = ha && typeof ha.privateIds === 'function' ? ha.privateIds() : null;
    if (!PRIVATE_DOMAINS.includes(String(id).split('.')[0]) && !(ids && ids.has(id))) return false;
    return !exempt().has(id);
  }

  /** The limits, checked and counted together. An answer when refused. */
  function limit(caller, entities) {
    const t = now();
    const actor = tablet(caller) ? `d:${caller.id}` : `p:${caller.sub}`;
    const mine = (hits.get(actor) || []).filter((h) => t - h < 60_000);
    totalHits = totalHits.filter((h) => t - h < 60_000);
    for (const [key, list] of hits) if (!list.some((h) => t - h < 60_000)) hits.delete(key);
    if (entities.some((e) => pendingEntities.has(e) || t - (entityAt.get(e) || -Infinity) < LIMITS.perEntityMs)) return WAIT;
    if (mine.length >= (tablet(caller) ? LIMITS.tablet : LIMITS.person) || totalHits.length >= LIMITS.total) return answer(429, 'limit reached, try again in a minute');
    if (inFlight >= LIMITS.inFlight) return answer(429, 'limit reached, too many at once');
    mine.push(t);
    hits.set(actor, mine);
    totalHits.push(t);
    entities.forEach((e) => entityAt.set(e, t));
    if (entityAt.size > 1000) entityAt.delete(entityAt.keys().next().value);
    return null;
  }

  /** One call_service: accepted with its context, failed, or unknown without an answer. */
  async function send(domain, service, serviceData, entityId) {
    let timer;
    const late = new Promise((done) => { timer = setTimeout(() => done({ outcome: 'unknown' }), answerMs); });
    const sent = Promise.resolve().then(() => call(domain, service, serviceData, entityId)).then(
      (res) => ({ outcome: 'accepted', context: res && res.context && (typeof res.context === 'string' ? res.context : res.context.id) }),
      () => ({ outcome: 'failed' }),
    );
    const first = await Promise.race([sent, late]);
    clearTimeout(timer);
    return first;
  }

  /**
   * What became of an accepted call: done with a state change that carries its context, unknown without one in time.
   * A light is also done when it is as asked: Home Assistant keeps one context per entity, so of a lamp and its group
   * switched together one call never sees its own. A thermostat (`slow`) can take longer than the 5 seconds that
   * context is kept (CONTEXT_RECENT_TIME_SECONDS), so there only its state counts. A newer command ends the wait.
   */
  function settle({ outcome, context }, entity, spec, params) {
    if (outcome !== 'accepted' || !settleMs) return outcome;
    const asAsked = () => { const st = spec.reached && ha.rawState(entity); return Boolean(st && spec.reached(params, st)); };
    let changed = seen.delete(context);
    if ((changed && !spec.slow) || asAsked()) return 'done';
    if (!context && !spec.reached) return 'unknown';
    return new Promise((done) => {
      let look;
      const end = (result) => {
        clearTimeout(wait);
        clearInterval(look);
        waiters.delete(context);
        if (settling.get(entity) === end) settling.delete(entity);
        done(result);
      };
      const wait = setTimeout(() => end(changed ? 'done' : 'unknown'), spec.slow ? slowMs : settleMs);
      if (wait.unref) wait.unref();
      if (spec.reached) {
        look = setInterval(() => { if (asAsked()) end('done'); }, LOOK_MS);
        if (look.unref) look.unref();
      }
      if (context) waiters.set(context, () => { changed = true; if (!spec.slow || asAsked()) end('done'); });
      settling.set(entity, end);
    });
  }

  /** The entity as it is now. An answer when it may not be commanded. */
  /** A device with chosen rooms switches what is in them and nothing else, so nothing that has no room either. */
  function inItsRooms(deviceId, id) {
    const { rooms } = record(deviceId);
    if (!rooms) return true;
    const all = (household() || {}).rooms || {};
    const area = ha.areaOf(id);
    return rooms.some((room) => Object.hasOwn(all, room) && inRoom(all[room], id, area));
  }

  function checkEntity(caller, id, spec) {
    // What a tablet may not see it may not switch either, and is not told about.
    if (!privateData(caller) && isPrivate(id)) return { refused: answer(409, 'unknown entity') };
    if (tablet(caller) && !inItsRooms(caller.id, id)) return { refused: answer(403, 'not allowed on this tablet') };
    if (only && !only.has(id)) return { refused: NOT_OPENED };
    const info = ha.entity(id);
    const st = ha.rawState(id);
    if (!info || info.disabled || !st) return { refused: answer(409, 'unknown entity') };
    if (info.hidden) return { refused: answer(409, 'entity is hidden') };
    if (info.category) return { refused: answer(409, 'entity is a configuration or diagnostic entity') };
    // A scene's state is when it last ran, "unknown" until then: only unavailable counts.
    const gone = st.s === 'unavailable' || (st.s === 'unknown' && !id.startsWith('scene.')) || (st.a && st.a.restored === true);
    if (gone) return { refused: answer(409, 'entity unavailable') };
    const options = ((household() || {}).entities || {})[id] || {};
    if (options.readOnly === true) return { refused: answer(403, 'entity is read-only') };
    if (spec.enable && options.commands !== true) return { refused: answer(403, 'entity not enabled for commands') };
    return { st };
  }

  async function runChecked(caller, request) {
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
    const command = typeof request.command === 'string' && Object.hasOwn(COMMANDS, request.command) ? request.command : null;
    if (!command) return answer(400, 'unknown command');
    const spec = COMMANDS[command];
    const [domain, service] = command.split('.');
    const several = 'entities' in request;
    if (several && (!spec.many || 'entity' in request)) return answer(400, 'unknown property');
    if (spec.group && 'entity' in request) return answer(400, 'unknown property');
    const asked = several ? request.entities : [request.entity];
    if (!spec.group) {
      if (!Array.isArray(asked) || !asked.length || asked.length > MANY_MAX || new Set(asked).size !== asked.length) return answer(400, 'not a list of entities');
      if (asked.some((id) => typeof id !== 'string' || !ENTITY_ID.test(id))) return answer(400, 'not an entity id');
      if (asked.some((id) => id.split('.')[0] !== domain)) return answer(400, 'command and entity domain differ');
    }
    if ('confirm' in request && (typeof request.confirm !== 'string' || request.confirm.length > 64)) return answer(400, 'wrong type');
    if (tablet(caller)) {
      const lvl = level(caller.id);
      if (lvl === 'locked') return answer(403, 'locked');
      if (record(caller.id).rights[spec.category] !== true) return answer(403, 'not allowed on this tablet');
      if (spec.group && record(caller.id).rooms) return answer(403, 'not allowed on this tablet'); // the whole house is more than its rooms
      if (spec.class === ELEVATED && lvl !== 'household') return answer(403, 'household PIN needed');
      use(caller.id);
    }
    if (spec.off && watering !== true) return answer(403, 'watering is not turned on');
    const badParams = checkParams(spec, request.params);
    if (badParams) return badParams;
    if (!ha || !call || !ha.connected()) return answer(503, 'Home Assistant not connected');
    const params = { ...(request.params || {}) };
    const serviceData = spec.data ? spec.data(params, household()) : params;
    if (!serviceData) return answer(400, 'out of range');
    let targets;
    let left = 0; // of several, those that may not or cannot be switched: not sent, and not called done
    if (spec.group) {
      if (only) return NOT_OPENED; // "all" would be a lie while only some may be switched
      const options = (household() || {}).entities || {};
      targets = ((ha.registry() || {}).entities || [])
        .filter((e) => e.id.startsWith(`${spec.group}.`) && !e.hidden && !e.category && !(options[e.id] && options[e.id].readOnly))
        .filter((e) => { const st = ha.rawState(e.id); return st && st.s === 'on'; })
        .map((e) => e.id);
    } else {
      const refusals = asked.map((id) => {
        const { refused, st } = checkEntity(caller, id, spec);
        return refused || checkAgainst(spec, params, st);
      });
      targets = asked.filter((id, i) => !refusals[i]);
      left = asked.length - targets.length;
      if (!targets.length) return refusals[0];
    }
    const who = tablet(caller) ? `d:${caller.id}` : `s:${caller.key}`;
    const entityKey = spec.group ? `all:${spec.group}` : request.entity;
    const paramsKey = JSON.stringify(Object.keys(params).sort().map((k) => [k, params[k]]));
    if (spec.confirm) {
      if (!('confirm' in request)) {
        for (const [key, c] of confirmations) if (c.expires <= now()) confirmations.delete(key);
        if (confirmations.size >= 200) return answer(429, 'limit reached, too many confirmations open');
        const id = randomBytes(16).toString('base64url');
        confirmations.set(id, { who, command, entity: entityKey, params: paramsKey, class: spec.class, expires: now() + CONFIRM_MS });
        return { status: 428, body: { error: 'confirm first', confirm: id, expires: CONFIRM_MS / 1000 } };
      }
      // Removed before anything else is done with it: two requests racing for one id cannot both pass.
      const c = confirmations.get(request.confirm);
      confirmations.delete(request.confirm);
      const valid = c && c.expires > now() && c.who === who && c.command === command && c.entity === entityKey && c.params === paramsKey && c.class === spec.class;
      if (!valid) return answer(403, 'confirmation not valid');
    } else if ('confirm' in request) return answer(400, 'unknown property');
    const limited = limit(caller, spec.group ? [] : targets);
    if (limited) return limited;
    inFlight += 1;
    targets.forEach((e) => { pendingEntities.add(e); if (settling.has(e)) settling.get(e)('accepted'); });
    let calls;
    try {
      // All at once: one after the other, each waiting for its state, ten lamps took 15 seconds.
      calls = await Promise.all(targets.map((entity) => send(domain, spec.group ? 'turn_off' : spec.service || service, spec.group ? {} : serviceData, entity)));
    } finally {
      // Home Assistant has them now: waiting for a slow device holds up nothing else, nor a newer command to it.
      inFlight -= 1;
      targets.forEach((e) => pendingEntities.delete(e));
    }
    const outcomes = await Promise.all(calls.map((sent, i) => settle(sent, targets[i], spec, params)));
    let outcome = 'done';
    if (outcomes.includes('failed') || left) outcome = 'failed';
    else if (outcomes.includes('unknown')) outcome = 'unknown';
    else if (outcomes.includes('accepted')) outcome = 'accepted';
    return { status: 200, body: { outcome, ...(spec.group || several ? { count: targets.length } : {}) } };
  }

  return {
    on: () => on,
    privateData,
    isPrivate,
    exempt,

    /** The only way to a service call. Every answer, refusals included, gets one log line without ids, names or values. */
    async run(caller, request) {
      const started = now();
      const spec0 = plain(request) && typeof request.command === 'string' && Object.hasOwn(COMMANDS, request.command) ? request.command : null;
      const out = await runChecked(caller, request);
      const actor = tablet(caller) ? `tablet ${caller.id}` : (person(caller) ? `person ${opaqueSub(caller.sub)}` : 'nobody');
      const cls = spec0 ? COMMANDS[spec0].class : '-';
      log.info(`command: ${actor} ${cls} ${spec0 || 'unknown'} ${out.status}${out.body.outcome ? ` ${out.body.outcome}` : ''} ${now() - started}ms`);
      return out;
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

    async rooms(caller, deviceId, rooms) {
      const refused = personChange(caller, deviceId);
      if (refused) return refused;
      const good = rooms === null || (Array.isArray(rooms) && rooms.length <= ROOMS_MAX && rooms.every((id) => typeof id === 'string' && ROOM_ID.test(id)));
      if (!good) return answer(400, 'rooms are a list of room ids, or null for the whole house');
      keep(deviceId, { rooms: rooms && [...new Set(rooms)] });
      end(deviceId);
      log.info(`rooms: tablet ${deviceId} changed by person ${opaqueSub(caller.sub)}`);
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
      const changes = { salt, [which]: hash, failed: 0, failedHousehold: 0, waitUntil: 0, pinsOff: false };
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
      dropConfirmations();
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
          level: level(id), method: t.method, idle: t.idle, rights: { ...t.rights }, rooms: t.rooms,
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

    /** Tells onWindow listeners about windows that ended or fell back by time, and forgets tablets that are gone. */
    start() {
      if (sweep) return;
      sweep = setInterval(() => {
        new Set([...windows.keys(), ...told.keys()]).forEach(tell);
        dropUnpaired();
      }, SWEEP_MS);
      if (sweep.unref) sweep.unref();
    },
    close() {
      clearInterval(sweep);
      sweep = null;
    },
  };
}
