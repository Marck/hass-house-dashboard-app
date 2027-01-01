// The connection to Home Assistant, read-only. One WebSocket, authenticated
// with a long-lived token of a dedicated non-admin user. It reconnects with
// backoff and keeps the registries (floors, areas, devices, entities) and the
// live states in memory.
//
// Read-only is enforced here, not trusted to the token: the only messages this
// module can send are the authentication, a ping (keep-alive) and the commands
// in READ.
// Neither the token nor the Home Assistant address is logged or returned.
import { readFileSync } from 'node:fs';
import { buildNetwork, keepNetworkRegistry } from './network.js';
import { avatarPath } from './avatar.js';
import { coverMark } from './cover.js';
import { createForecast } from './forecast.js';
import { areaByName } from '../frontend/js/place.js';
import { clearText, isAddress, isSensitive } from './sensitive.js';

export { isAddress, isSensitive };

/** The registry lists, loaded on every connect and every 15 minutes. */
export const LISTS = Object.freeze([
  'config/floor_registry/list',
  'config/area_registry/list',
  'config/device_registry/list',
  'config/entity_registry/list',
]);

/**
 * Registry changes, to reload the lists at once instead of at the next refresh.
 * A non-admin user may subscribe to these (Home Assistant 2026.11.1,
 * auth/permissions/events.py, SUBSCRIBE_ALLOWLIST).
 */
export const REGISTRY_EVENTS = Object.freeze(['floor_registry_updated', 'area_registry_updated', 'device_registry_updated', 'entity_registry_updated']);

/**
 * Energy reads (step 7). None needs an admin user (Home Assistant 2026.12.3:
 * no require_admin on these handlers). Their parameters are built by
 * energy.js from Home Assistant's own Energy settings, never from a request.
 */
export const ENERGY_READ = Object.freeze(['energy/get_prefs', 'energy/info', 'energy/solar_forecast', 'recorder/statistic_during_period', 'recorder/statistics_during_period']);

/** The weather's forecast (forecast.js), and ending a subscription of this connection. */
export const FORECAST_READ = Object.freeze(['weather/subscribe_forecast', 'unsubscribe_events']);

/** Every command this connection may send. Nothing here can change anything. */
export const READ = Object.freeze([...LISTS, 'subscribe_entities', 'subscribe_events', ...ENERGY_READ, ...FORECAST_READ]);
// The domains a command may target (commands.js); their registry entries are kept in the backend for revalidation.
const COMMAND_DOMAINS = ['light', 'switch', 'climate', 'media_player', 'scene', 'script', 'valve', 'input_boolean'];

// The browser gets only the attributes the dashboard reads (an allowlist): a
// new attribute in Home Assistant never reaches it by accident. Anything that
// can carry a credential (entity_picture, tokens), identify the network (MAC
// and IP addresses, host and Wi-Fi names) or locate someone (coordinates,
// addresses) is left out because it is not listed. Adding a key here is a
// deliberate change: check what its values can hold first.
const BASE_ATTR = ['friendly_name', 'device_class', 'unit_of_measurement'];
const ALLOWED_ATTR = {
  light: [...BASE_ATTR, 'brightness', 'supported_color_modes'],
  climate: [...BASE_ATTR, 'temperature', 'current_temperature', 'min_temp', 'max_temp', 'target_temp_step', 'target_temp_low', 'target_temp_high',
    'hvac_modes', 'hvac_action', 'fan_mode', 'fan_modes'],
  sun: [...BASE_ATTR, 'next_rising', 'next_setting'],
  // Not its name: that is often the town.
  weather: ['temperature', 'temperature_unit'],
  // restored: Home Assistant only restored it after a restart; its integration no longer provides it.
  media_player: [...BASE_ATTR, 'media_title', 'media_artist', 'volume_level', 'supported_features', 'restored'],
  // People, their trackers and zones send their name only: a person's state is
  // the zone they are in (home, not_home or a zone's name), never where in it.
  person: ['friendly_name'],
  device_tracker: ['friendly_name'],
  // A camera's entity_picture and access_token open its image to anyone holding them: never sent.
  camera: ['friendly_name'],
  zone: ['friendly_name'],
  // What happened, as a word (ring): a doorbell can report more than a ring.
  event: [...BASE_ATTR, 'event_type'],
};
// Only the domains the dashboard shows reach the browser, as states and as
// registry entries: no device trackers, zones, calendars or
// anything else Home Assistant has. Add a domain only with a documented reason.
// Cameras: their state only (idle, recording, streaming, off); the image comes from camera.js.
// Scenes and scripts: their name and whether they can be started, for the buttons a person chose (cleanState).
export const STREAM_DOMAINS = Object.freeze(['light', 'switch', 'climate', 'media_player', 'binary_sensor', 'sensor', 'sun', 'weather', 'person', 'camera', 'scene', 'script']);
const streamed = (id) => STREAM_DOMAINS.includes(String(id).split('.')[0]);
// A number helper reaches it only with an amount of money or a price as its unit (EUR, €/kWh): the costs
// card reckons with those a person chose. What the other helpers are for is nobody's business.
const MONEY = /^(€|\$|£|EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|CAD|AUD|NZD)\s*(\/[^/]+)?$/;
/** Helpers and events a household can choose from in the settings (helpers()). The browser gets only the ones it uses: keep(). */
export const CHOSEN_DOMAINS = Object.freeze(['input_select', 'input_boolean', 'event']);
const choosable = (id) => CHOSEN_DOMAINS.includes(String(id).split('.')[0]);
/** An event that says somebody rings the doorbell, by its class: the browser gets it without a choice (doorbell.js). */
const isBell = (id, cls) => String(id).startsWith('event.') && cls === 'doorbell';
const moneyHelper = (id, st) => String(id).startsWith('input_number.') && MONEY.test(String((st && st.a && st.a.unit_of_measurement) || '').trim());

/** The attribute names an entity of this domain may send to the browser. */
export const allowedAttributes = (domain) => ALLOWED_ATTR[domain] || BASE_ATTR;
// Entities that are a location or a network name whatever their state: a
// phone's geocoded location (its state is a street address) and its Wi-Fi name.
const PRIVATE_ID = /^sensor\..*_(geocoded_location|b?ssid)$/;
// A parcel's own sensor carries the code in its id and its name, and with that code anybody can follow the parcel.
const PARCEL_ID = /^(binary_)?sensor\..*(parcel|package|shipment|pakket|zending)[a-z]*_(?=[a-z0-9_]*\d{6})[a-z0-9_]+$/;
const GEOCODED_ATTR = ['Location', 'Thoroughfare', 'Postal Code', 'ISO Country Code'];
const BATCH_MS = 500;
// A rename touches several entries; one reload after the burst is enough.
const REGISTRY_SETTLE_MS = 2000;

/**
 * One state as the browser gets it: the state, the allowed attributes of its
 * domain (ALLOWED_ATTR) whose value is not sensitive (isSensitive), and when it
 * last changed. Home Assistant's context (which user did it) is dropped. An
 * entity whose state is sensitive, that is a location (see PRIVATE_ID) or a
 * single parcel is not sent at all: null.
 */
export function cleanState(compressed, id = '') {
  const raw = Object(compressed && compressed.a);
  if (isSensitive(compressed && compressed.s) || PRIVATE_ID.test(id) || PARCEL_ID.test(id) || GEOCODED_ATTR.some((k) => k in raw)) return null;
  const attributes = {};
  for (const key of allowedAttributes(id.split('.')[0])) {
    if (Object.hasOwn(raw, key) && !isSensitive(raw[key])) attributes[key] = raw[key];
  }
  // A scene's state is when it last ran, which says what somebody did when; the browser needs only whether it is there.
  if (id.startsWith('scene.')) return { s: compressed && compressed.s === 'unavailable' ? 'unavailable' : 'ready', a: attributes, lc: null };
  // A script: running now, or ready. Not when it last ran, for the same reason.
  if (id.startsWith('script.')) return { s: { unavailable: 'unavailable', on: 'running' }[compressed && compressed.s] || 'ready', a: attributes, lc: null };
  // A person's picture is served by the backend (avatar.js); the browser only learns that there is one.
  if (id.startsWith('person.') && avatarPath(raw.entity_picture)) attributes.picture = true;
  // So is the cover of what a speaker plays (cover.js); of that one the browser learns when it changes.
  const cover = id.startsWith('media_player.') && coverMark(raw);
  if (cover) attributes.cover = cover;
  return { s: String(compressed && compressed.s), a: attributes, lc: Number(compressed && (compressed.lc || compressed.lu)) || null };
}

/**
 * Every state that may reach the browser, cleaned; the ones that may not are
 * left out: other domains, and entities the household withholds (hidden people).
 * So is one that cannot be read: it must not cost the browser all the others.
 * `needed`: the ids the dashboard reads (keep() of createHa); a helper or an event goes out only when it is one, or a doorbell.
 */
function cleanAll(entries, withheld, needed, odd = () => {}) {
  const out = {};
  for (const [id, st] of entries) {
    try {
      const wanted = streamed(id) || moneyHelper(id, st) || (choosable(id) && needed.has(id)) || isBell(id, st && st.a && st.a.device_class);
      if (!wanted || withheld.has(id)) continue;
      const clean = cleanState(st, id);
      if (clean) out[id] = clean;
    } catch (error) {
      odd(error);
    }
  }
  return out;
}

const COMMAND_MS = 30_000;
const PING_MS = 30_000;
const REFRESH_MS = 15 * 60_000;
const LOAD_RETRY_MS = 30_000; // no registry yet: there is no house to show until it is there
const ODD_LOG_MS = 60_000;
const RETRY_MAX_MS = 60_000;
const AUTH_RETRY_MS = 5 * 60_000; // a refused token is tried again, the Secret may have changed

// Plain http carries the token unencrypted, so only to a host on a trusted
// network: inside the cluster (a Service name), this machine, the local network
// (a private or link-local address, an mDNS .local name). Anything else needs https.
const TRUSTED_NAME = /^(localhost|[a-z0-9-]+|.+\.svc(\.cluster\.local)?|.+\.cluster\.local|.+\.local)$/i;
const PRIVATE_V4 = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/;
const PRIVATE_V6 = /^\[(::1|f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*)\]$/i;
/** True when HASS_URL may be plain http: the host is on a trusted network (see above). */
export function httpAllowed(hostname) {
  const host = String(hostname || '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return PRIVATE_V4.test(host);
  if (host.startsWith('[')) return PRIVATE_V6.test(host);
  return TRUSTED_NAME.test(host);
}

/**
 * Settings for live mode: HASS_URL (http or https, the base of Home Assistant;
 * http only to a host on a trusted network, httpAllowed)
 * and the token from HASS_TOKEN_FILE (preferred, a mounted Secret) or HASS_TOKEN.
 * Throws with a message that names the setting, never its value.
 */
export function haSettings(env) {
  let base;
  try {
    base = new URL(env.HASS_URL || '');
  } catch {
    throw new Error('HASS_URL must be the http or https address of Home Assistant');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('HASS_URL must be a plain http or https address of Home Assistant');
  }
  if (base.protocol === 'http:' && !httpAllowed(base.hostname)) {
    throw new Error('HASS_URL over plain http is only allowed inside the cluster or on a private address; use https');
  }
  if (Boolean(env.HASS_TOKEN) === Boolean(env.HASS_TOKEN_FILE)) throw new Error('set exactly one of HASS_TOKEN_FILE and HASS_TOKEN');
  const url = new URL('api/websocket', base.href.endsWith('/') ? base.href : `${base.href}/`);
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const file = env.HASS_TOKEN_FILE;
  const token = file ? () => readFileSync(file, 'utf8').trim() : () => env.HASS_TOKEN.trim();
  if (!token()) throw new Error('the Home Assistant token is empty');
  return { url: url.href, base: base.href, token };
}

// Private data (step 10): only for a person or a tablet with its household window
// open. People and their trackers and zones; the entities the network map is
// built from (UniFi, the speedtest, Zigbee signal); people's phones.
const PRIVATE_PLATFORMS = ['unifi', 'speedtestdotnet', 'mobile_app'];
const PRIVATE_ZHA_KEYS = ['rssi', 'lqi'];
// Cameras, alarm panels and locks show who is home and whether the house is open:
// private unless a person exempts one (EXEMPT_DOMAINS in commands.js), such as a babycam.
// Scripts too: their names tell how the house works. A tablet gets the ones a person made a button of.
export const PRIVATE_DOMAINS = Object.freeze(['person', 'device_tracker', 'zone', 'camera', 'alarm_control_panel', 'lock', 'script']);
// A lock reported as a binary sensor says the same as a lock.
const PRIVATE_CLASSES = ['lock'];

// What a camera, alarm panel or lock brings along (detections, recording, privacy mode, an indicator
// light, who opened it) tells the same as the thing itself. Its climate readings are the room's.
const PART_OWNERS = ['camera', 'alarm_control_panel', 'lock'];
const ROOM_READINGS = ['temperature', 'humidity'];

const domainOf = (e) => String(e.entity_id).split('.')[0];
/** Private whatever it belongs to: people, phones, the network, cameras, alarm panels and locks. */
const privateItself = (e) => PRIVATE_DOMAINS.includes(domainOf(e)) || PRIVATE_PLATFORMS.includes(e.platform)
  || (e.platform === 'zha' && PRIVATE_ZHA_KEYS.includes(e.translation_key))
  || (domainOf(e) === 'binary_sensor' && PRIVATE_CLASSES.includes(e.device_class));

/**
 * What is private only because it sits on the device of a camera, alarm panel or lock, with those
 * it belongs to: Map id -> [owner ids]. It becomes visible with them; what is private itself does not.
 */
export function privateParts(entities = []) {
  const owners = new Map();
  entities.forEach((e) => {
    if (e.device_id && PART_OWNERS.includes(domainOf(e))) owners.set(e.device_id, [...(owners.get(e.device_id) || []), e.entity_id]);
  });
  return new Map(entities.filter((e) => owners.has(e.device_id) && !privateItself(e)
    && !(domainOf(e) === 'sensor' && ROOM_READINGS.includes(e.device_class || e.translation_key)))
    .map((e) => [e.entity_id, owners.get(e.device_id)]));
}

/** The entity ids that are private data. `entities`: Home Assistant's entity registry, each with the device class of its state. */
export function privateEntities(entities = []) {
  const parts = privateParts(entities);
  return new Set(entities.filter((e) => parts.has(e.entity_id) || privateItself(e)).map((e) => e.entity_id));
}

/** The registry without private entities, and without the names of devices that only had those. */
export function withoutPrivate(registry, isPrivate) {
  const entities = registry.entities.filter((e) => !isPrivate(e.id));
  const used = new Set(entities.map((e) => e.device).filter(Boolean));
  const deviceNames = Object.fromEntries(Object.entries(registry.deviceNames || {}).filter(([id]) => used.has(id)));
  return { ...registry, deviceNames, entities };
}

/** The rows of a registry answer that say which entry they are: one odd row must not cost the whole house. */
export function rows(list, key) {
  if (!Array.isArray(list)) throw new Error('not a list');
  return list.filter((row) => row && typeof row[key] === 'string');
}
const LIST_KEYS = ['floor_id', 'area_id', 'id', 'entity_id']; // of LISTS, in that order

/** What the browser gets: the fields the dashboard uses, nothing else. */
export function shapeRegistry({ floors = [], areas = [], devices = [], entities = [] }) {
  const deviceArea = new Map(devices.map((d) => [d.id, d.area_id || null]));
  // A permanent speaker group is its own media player; Home Assistant's cast
  // integration says so only through the device's model (2026.11.1).
  const groups = new Set(devices.filter((d) => d.model === 'Google Cast Group').map((d) => d.id));
  // A room groups a device's entities under its name (the user's name first).
  const named = new Map(devices.map((d) => [d.id, d.name_by_user || d.name || null]).filter(([, name]) => name));
  // The weather is read from its state; its name here is often the town.
  const shown = entities.filter((e) => !e.disabled_by && (streamed(e.entity_id) || domainOf(e) === 'event') && !e.entity_id.startsWith('weather.') && !PARCEL_ID.test(e.entity_id));
  const deviceNames = {};
  shown.forEach((e) => { if (named.has(e.device_id)) deviceNames[e.device_id] = named.get(e.device_id); });
  return {
    floors: floors.map((f) => ({ id: f.floor_id, name: f.name, level: f.level ?? null })),
    areas: areas.map((a) => ({ id: a.area_id, name: a.name, floor: a.floor_id || null })),
    devices: devices.length,
    deviceNames,
    entities: shown
      .map((e) => ({
        id: e.entity_id,
        domain: e.entity_id.split('.')[0],
        name: e.name || e.original_name || null,
        area: e.area_id || deviceArea.get(e.device_id) || null,
        hidden: Boolean(e.hidden_by),
        // config or diagnostic: an integration's settings, not something to show
        category: e.entity_category === 'config' || e.entity_category === 'diagnostic' ? e.entity_category : null,
        ...(e.entity_id.startsWith('media_player.') && groups.has(e.device_id) ? { group: true } : {}),
        ...(named.has(e.device_id) ? { device: e.device_id } : {}),
        // Somebody's phone or tablet: it is charged every day, so its battery is nobody else's business.
        ...(e.platform === 'mobile_app' ? { phone: true } : {}),
      })),
  };
}

/**
 * `WebSocketImpl` and `timers` are for tests. `status()` and `registry()` are
 * what the API serves.
 */
/**
 * `withhold()` returns the entity ids the household does not want in browsers
 * (hidden people); they stay in the backend. Entities hidden in Home Assistant
 * stay there too, except people (their own setting) and the ids `keep()` returns:
 * the ones the dashboard reads although hidden (the Energy settings' sensors).
 * Call `resend()` after either changes.
 */
export function createHa({ url, token, WebSocketImpl = globalThis.WebSocket, log = console, now = Date.now, timers = globalThis, withhold = () => new Set(), keep = () => new Set() }) {
  let ws = null;
  let state = 'stopped'; // connecting, connected, auth_failed, unreachable, stopped
  let version = null;
  let since = null;
  let registry = null;
  let netRegistry = null; // UniFi and ZHA entries for the network map, never sent as they are
  // The device class of an entity is in its state: Home Assistant's list of entities leaves it out (as_partial_dict in its
  // entity_registry.py), and an entity from YAML need not be in that list. The last one known counts.
  const classes = new Map();
  let entries = []; // the entity registry as it came
  let facts = null; // privacy(), until one of the two changes
  let statesSeen = false; // the first full list of states is in
  let hiddenIds = new Set(); // hidden in Home Assistant, people excepted
  const sentHelpers = new Set(); // the helpers and events browsers know
  let commandEntities = new Map(); // entity id -> { hidden, category, disabled, area, name }, for commands.js only
  const contextListeners = new Set();
  let serviceCallerTaken = false;
  let calendarList = null; // calendar entities: id and name only, for the settings and for checking requests
  const states = new Map(); // entity id -> compressed state as Home Assistant sent it
  const listeners = new Set();
  // The weather's forecast (forecast.js). Its subscriptions are read commands like the others.
  const follow = (type, params) => {
    const id = nextId++;
    if (READ.includes(type)) send({ ...params, id, type });
    return id;
  };
  const forecast = createForecast({
    now,
    weathers: () => {
      const withheld = withheldNow();
      return [...states].filter(([id]) => id.startsWith('weather.') && !withheld.has(id));
    },
    subscribe: (kind, entity) => follow('weather/subscribe_forecast', { entity_id: entity, forecast_type: kind }),
    unsubscribe: (id) => follow('unsubscribe_events', { subscription: id }),
  });
  const followWeather = () => { if (state === 'connected' && !fresh) forecast.follow(); };
  let subId = null;
  let fresh = false; // the next state message of this subscription is the full list
  let lostAt = null; // when its data stopped arriving, as long as it does not
  let pending = null; // { reset, set: Set, remove: Set } until the next batch
  let batchTimer = null;
  let loadedAt = null;
  let nextId = 1;
  let lastSeen = 0;
  let attempt = 0;
  let retryTimer = null;
  let pingTimer = null;
  let refreshTimer = null;
  let registryTimer = null;
  const registrySubs = new Set(); // subscription ids of REGISTRY_EVENTS
  const waiting = new Map(); // id -> { done, fail, timer }

  /** What Home Assistant sends is handled in callbacks, where an error would end the whole server. An odd message is left out instead. */
  let oddAt = -Infinity;
  const odd = (error) => {
    if (now() - oddAt < ODD_LOG_MS) return;
    oddAt = now();
    log.warn(`home assistant: something it sent could not be used (${error.name})`);
  };
  const safely = (fn) => (...args) => {
    try {
      fn(...args);
    } catch (error) {
      odd(error);
    }
  };

  const setState = (next) => {
    if (state !== next) since = now();
    state = next;
  };

  function send(message) {
    ws.send(JSON.stringify(message));
  }

  /** A read command. Anything not in READ is refused before it is sent. `params` cannot replace the id or the type. */
  function command(type, params = {}) {
    if (!READ.includes(type)) return Promise.reject(new Error(`refused: ${type} is not a read command`));
    return exchange(type, params);
  }

  /** Sends one message and waits for its result. Only command() and the service caller use it. */
  function exchange(type, params, { dropOnTimeout = true } = {}) {
    if (state !== 'connected') return Promise.reject(new Error('not connected'));
    const id = nextId++;
    return new Promise((done, fail) => {
      const timer = timers.setTimeout(() => {
        waiting.delete(id);
        fail(new Error('timeout'));
        // A slow device is not a dead connection: only read commands drop it.
        if (dropOnTimeout) drop('timeout');
      }, COMMAND_MS);
      waiting.set(id, { done, fail, timer });
      send({ ...params, id, type });
    });
  }

  async function load() {
    try {
      const [floors, areas, devices, entities] = (await Promise.all(LISTS.map((type) => command(type)))).map((list, i) => rows(list, LIST_KEYS[i]));
      registry = shapeRegistry({ floors, areas, devices, entities });
      netRegistry = keepNetworkRegistry({ devices, entities });
      entries = entities;
      facts = null;
      hiddenIds = new Set(entities.filter((e) => e.hidden_by && !String(e.entity_id).startsWith('person.')).map((e) => e.entity_id));
      const deviceArea = new Map(devices.map((x) => [x.id, x.area_id || null]));
      commandEntities = new Map(entities.filter((e) => COMMAND_DOMAINS.includes(String(e.entity_id).split('.')[0])).map((e) => [e.entity_id, {
        hidden: Boolean(e.hidden_by), disabled: Boolean(e.disabled_by),
        category: e.entity_category === 'config' || e.entity_category === 'diagnostic' ? e.entity_category : null,
        area: e.area_id || deviceArea.get(e.device_id) || null, name: e.name || e.original_name || '',
      }]));
      calendarList = entities.filter((e) => e.entity_id.startsWith('calendar.') && !e.disabled_by)
        .map((e) => ({ id: e.entity_id, name: String(e.name || e.original_name || e.entity_id.slice('calendar.'.length)).slice(0, 80) }));
      const first = !loadedAt;
      loadedAt = now();
      // States wait for the first registry: until then nothing says which are hidden or private.
      if (first) queue({ reset: true });
      return true;
    } catch (error) {
      log.warn(`home assistant: registry not loaded (${error.message.startsWith('refused') ? 'refused' : error.message})`);
      if (!loadedAt && state === 'connected') {
        timers.clearTimeout(registryTimer);
        registryTimer = timers.setTimeout(load, LOAD_RETRY_MS);
      }
      return false;
    }
  }

  /** A registry changed: reload once the burst is over, then send every state again so the browser rebuilds. */
  function registryChanged() {
    timers.clearTimeout(registryTimer);
    registryTimer = timers.setTimeout(async () => {
      registryTimer = null;
      if (await load()) queue({ reset: true });
    }, REGISTRY_SETTLE_MS);
  }

  function subscribeRegistry() {
    if (!READ.includes('subscribe_events')) return;
    registrySubs.clear();
    for (const eventType of REGISTRY_EVENTS) {
      const id = nextId++;
      registrySubs.add(id);
      send({ id, type: 'subscribe_events', event_type: eventType });
    }
  }

  /** Tell the listeners what changed, at most every BATCH_MS: chatty sensors would flood a tablet. */
  function queue(change) {
    pending = pending || { reset: false, set: new Set(), remove: new Set() };
    if (change.reset) Object.assign(pending, { reset: true, set: new Set(), remove: new Set() });
    for (const id of change.set || []) { pending.set.add(id); pending.remove.delete(id); }
    for (const id of change.remove || []) { pending.remove.add(id); pending.set.delete(id); }
    if (!batchTimer) batchTimer = timers.setTimeout(safely(flush), BATCH_MS);
  }

  function flush() {
    batchTimer = null;
    if (!pending || !loadedAt) return; // kept until the first registry (load() queues a reset)
    const batch = pending;
    pending = null;
    let out;
    if (batch.reset) out = { reset: true, set: snapshot() };
    else {
      const withheld = withheldNow();
      const set = remember(cleanAll([...batch.set].filter((id) => states.has(id)).map((id) => [id, states.get(id)]), withheld, neededIds(), odd));
      // A state that turned into an address is removed, so its last value does not linger.
      // A removed entity that was never streamed, or is withheld, is not named either.
      const known = (id) => (streamed(id) || sentHelpers.has(id)) && !withheld.has(id);
      const hidden = [...batch.set].filter((id) => states.has(id) && known(id) && !(id in set));
      out = { set, remove: [...batch.remove].filter(known).concat(hidden) };
    }
    for (const fn of listeners) {
      try {
        fn(out);
      } catch {
        // One broken listener must not stop the others.
      }
    }
  }

  function noteClass(id, st) {
    const cls = st && st.a && st.a.device_class;
    if (typeof cls !== 'string' || classes.get(id) === cls) return;
    classes.set(id, cls);
    facts = null;
  }

  /**
   * ids: private data (privateEntities), for a person or an open household window only.
   * parts: what belongs to a camera, alarm panel or lock (privateParts).
   */
  function privacy() {
    if (!facts) {
      const listed = new Set(entries.map((e) => e.entity_id));
      const all = entries.map((e) => ({ ...e, device_class: classes.get(e.entity_id) || null }))
        .concat([...classes].filter(([id]) => !listed.has(id)).map(([id, cls]) => ({ entity_id: id, device_class: cls })));
      facts = { ids: privateEntities(all), parts: privateParts(all) };
    }
    return facts;
  }

  /** What the dashboard reads although it is hidden or a helper; keep() is told which helpers there are. */
  const neededIds = () => keep([...states.keys()].filter(choosable));

  /** What stays in the backend: the household's withheld ids, and hidden entities the dashboard does not need. */
  function withheldNow() {
    const out = new Set(withhold());
    const needed = neededIds();
    hiddenIds.forEach((id) => { if (!needed.has(id)) out.add(id); });
    return out;
  }

  /** Which helpers and events browsers were sent, so only those are named when they go. */
  function remember(set) {
    Object.keys(set).filter((id) => !streamed(id)).forEach((id) => sentHelpers.add(id));
    return set;
  }

  const snapshot = () => remember(cleanAll(states, withheldNow(), neededIds(), odd));
  const arriving = () => state === 'connected' && !fresh && Boolean(loadedAt);
  /** Home Assistant is away, and what it said last still stands. Not when it refuses the token: somebody may have taken that back. */
  const stands = () => Boolean(lostAt && registry) && !arriving() && !['auth_failed', 'stopped'].includes(state);

  /** The registry as a browser gets it: not even the names of hidden entities, except the ones the dashboard needs. */
  function shownRegistry() {
    if (!registry || !statesSeen) return null;
    const needed = neededIds();
    return withoutPrivate(registry, (id) => !needed.has(id) && (hiddenIds.has(id) || (id.startsWith('event.') && !isBell(id, classes.get(id)))));
  }

  /** The context id of a compressed state or diff (a string, or { id }), for commands.js to match its calls. */
  function tellContext(compressed) {
    const c = compressed && compressed.c;
    const id = typeof c === 'string' ? c : (c && typeof c.id === 'string' ? c.id : null);
    if (id) contextListeners.forEach((fn) => fn(id));
  }

  /** Home Assistant's state message: a = added (full), c = changed (diff), r = removed. */
  function onStates(event) {
    if (fresh) {
      fresh = false;
      lostAt = null;
      states.clear();
      for (const [id, st] of Object.entries(event.a || {})) { states.set(id, st); noteClass(id, st); }
      statesSeen = true;
      const listed = new Set(entries.map((e) => e.entity_id));
      for (const id of classes.keys()) if (!states.has(id) && !listed.has(id)) classes.delete(id); // long gone
      followWeather();
      return queue({ reset: true });
    }
    const set = [];
    for (const [id, st] of Object.entries(event.a || {})) { states.set(id, st); noteClass(id, st); set.push(id); tellContext(st); }
    for (const [id, diff] of Object.entries(event.c || {})) {
      const old = states.get(id);
      if (!old) continue;
      const add = (diff && diff['+']) || {};
      tellContext(add);
      const next = { ...old, a: { ...(old.a || {}), ...(add.a || {}) } };
      if ('s' in add) next.s = add.s;
      if ('lc' in add) next.lc = add.lc;
      if ('lu' in add) next.lu = add.lu;
      for (const key of (diff && diff['-'] && diff['-'].a) || []) delete next.a[key];
      states.set(id, next);
      noteClass(id, next);
      set.push(id);
    }
    for (const id of event.r || []) states.delete(id);
    if ([...set, ...(event.r || [])].some((id) => id.startsWith('weather.'))) followWeather();
    queue({ set, remove: event.r || [] });
  }

  function subscribe() {
    const type = 'subscribe_entities';
    if (!READ.includes(type)) return;
    subId = nextId++;
    fresh = true;
    send({ id: subId, type });
  }

  function clearTimers() {
    timers.clearInterval(pingTimer);
    timers.clearInterval(refreshTimer);
    timers.clearTimeout(registryTimer);
    pingTimer = null;
    refreshTimer = null;
    registryTimer = null;
    for (const [, w] of waiting) {
      timers.clearTimeout(w.timer);
      w.fail(new Error('disconnected'));
    }
    waiting.clear();
  }

  /** Close this socket and plan the next try. */
  function drop(reason) {
    if (!ws) return;
    const old = ws;
    ws = null;
    if (arriving()) lostAt = now();
    forecast.lost();
    clearTimers();
    try {
      old.close();
    } catch {
      // Already closed.
    }
    if (state === 'stopped') return;
    const authFailed = reason === 'auth_invalid';
    if (state === 'connected') log.warn(`home assistant: connection lost (${reason})`);
    setState(authFailed ? 'auth_failed' : 'unreachable');
    const wait = authFailed ? AUTH_RETRY_MS : Math.min(RETRY_MAX_MS, 1000 * 2 ** attempt);
    attempt += 1;
    retryTimer = timers.setTimeout(connect, wait);
  }

  function onMessage(event) {
    lastSeen = now();
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (msg.type === 'auth_required') {
      let access;
      try {
        access = token();
      } catch {
        log.warn('home assistant: token file not readable');
        return drop('token');
      }
      return send({ type: 'auth', access_token: access });
    }
    if (msg.type === 'auth_invalid') {
      log.warn('home assistant: the token was refused');
      return drop('auth_invalid');
    }
    if (msg.type === 'auth_ok') {
      attempt = 0;
      version = typeof msg.ha_version === 'string' ? msg.ha_version.slice(0, 20) : null;
      setState('connected');
      log.info(`home assistant: connected${version ? ` (version ${version})` : ''}`);
      // A connection that stops answering is dropped and made again.
      pingTimer = timers.setInterval(() => {
        if (now() - lastSeen > 2 * PING_MS) return drop('silent');
        send({ id: nextId++, type: 'ping' });
      }, PING_MS);
      refreshTimer = timers.setInterval(() => { load(); followWeather(); }, REFRESH_MS);
      load();
      subscribe();
      subscribeRegistry();
      return;
    }
    if (msg.type === 'event' && msg.id === subId && msg.event) return onStates(msg.event);
    if (msg.type === 'event' && registrySubs.has(msg.id)) return registryChanged();
    if (msg.type === 'event' && forecast.take(msg.id, msg.event)) return;
    if (msg.type === 'result' && forecast.answered(msg.id, msg.success)) return;
    if (msg.type === 'result' && registrySubs.has(msg.id)) {
      if (!msg.success) log.warn(`home assistant: registry updates refused (${String(msg.error && msg.error.code).slice(0, 40)}), reloading every 15 minutes only`);
      return;
    }
    if (msg.type === 'result' && msg.id === subId && !msg.success) {
      log.warn(`home assistant: live states refused (${String(msg.error && msg.error.code).slice(0, 40)})`);
      return;
    }
    const w = msg.type === 'result' && waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    timers.clearTimeout(w.timer);
    if (msg.success) w.done(msg.result);
    else w.fail(new Error(`error ${String(msg.error && msg.error.code).slice(0, 40)}`));
  }

  function connect() {
    retryTimer = null;
    if (state === 'stopped') return;
    if (state !== 'auth_failed') setState('connecting');
    let socket;
    try {
      socket = new WebSocketImpl(url);
    } catch {
      ws = {};
      return drop('socket');
    }
    ws = socket;
    socket.addEventListener('message', safely((event) => ws === socket && onMessage(event)));
    socket.addEventListener('close', () => ws === socket && drop('closed'));
    socket.addEventListener('error', () => ws === socket && drop('error'));
  }

  return {
    start() {
      if (state !== 'stopped') return;
      setState('connecting');
      connect();
    },
    stop() {
      setState('stopped');
      timers.clearTimeout(retryTimer);
      timers.clearTimeout(batchTimer);
      batchTimer = null;
      drop('stopped');
    },
    command,
    status() {
      const counts = registry && { floors: registry.floors.length, areas: registry.areas.length, devices: registry.devices, entities: registry.entities.length };
      return { state, since, version, loadedAt, counts: counts || null, states: state === 'connected' && !fresh ? states.size : null };
    },
    registry: shownRegistry,
    /**
     * The registry for a tablet without the household window: no private entities, no people's
     * names. `exempt`: private entities a person made visible to guests (commands.js).
     */
    guestRegistry(exempt = new Set()) {
      const shown = shownRegistry();
      return shown && withoutPrivate(shown, (id) => !exempt.has(id) && (privacy().ids.has(id) || PRIVATE_DOMAINS.includes(id.split('.')[0])));
    },
    privateIds: () => privacy().ids,
    privateParts: () => privacy().parts,
    /** Registry facts about an entity a command may target, or null (commands.js). Never sent to a browser. */
    entity: (id) => commandEntities.get(id) || null,
    /** The area it is in: its own, its device's, or the one that a speaker or a scene without one is named after, as on the page. */
    areaOf(id) {
      const info = commandEntities.get(id);
      if (!info || info.area) return info ? info.area : null;
      const kind = { media_player: 'speaker', scene: 'scene', script: 'scene' }[id.split('.')[0]];
      const st = states.get(id);
      const named = kind && registry && areaByName(kind, String((st && st.a && st.a.friendly_name) || info.name), registry.areas);
      return named ? named.id : null;
    },
    /** The state as Home Assistant sent it (commands.js checks capabilities and ranges). Never sent to a browser. */
    rawState: (id) => (state === 'connected' && !fresh ? states.get(id) || null : null),
    connected: () => state === 'connected' && !fresh,
    /** fn(contextId) for every state change that carries one; returns a function that stops it. */
    onContext(fn) {
      contextListeners.add(fn);
      return () => contextListeners.delete(fn);
    },
    /**
     * The function that sends call_service, handed out once: main.js gives it to
     * the command module and nothing else can get it. One entity as target and
     * only the service data the command module validated; never a template, list or script.
     */
    serviceCaller() {
      if (serviceCallerTaken) throw new Error('the service caller was handed out already');
      serviceCallerTaken = true;
      return (domain, service, serviceData, entityId) => exchange('call_service', {
        domain, service, service_data: serviceData, target: { entity_id: entityId },
      }, { dropOnTimeout: false });
    },
    /** Every state, without credentials or context. */
    states: () => (arriving() ? snapshot() : null),
    /** While Home Assistant is away: how the house was, and when that stopped being current. Else null. */
    last: () => (stands() ? { at: lostAt, states: snapshot() } : null),
    /** Whether Home Assistant's data arrives now (/healthz/data). */
    arriving,
    /**
     * The calendars Home Assistant has: id and name only, or null before the registry loaded.
     * One that is hidden there is left out, unless the household has `chosen` it.
     */
    calendars: (chosen = []) => (calendarList ? calendarList.filter((c) => !hiddenIds.has(c.id) || chosen.includes(c.id)).map((c) => ({ ...c })) : null),
    /** The hours and days ahead (forecast.js), or null before Home Assistant's first data. They hold while it is away for a while. */
    forecast: () => (arriving() || stands() ? forecast.get() : null),
    /**
     * The helpers and events a person can choose from in the settings, or null while they are not known: id and name
     * only, and of an event the camera of the same device, which is most likely the one at the door.
     */
    helpers() {
      if (!arriving()) return null;
      const needed = neededIds();
      return [...states].filter(([id]) => choosable(id) && (!hiddenIds.has(id) || needed.has(id))).map(([id, st]) => {
        const camera = id.startsWith('event.') && (privacy().parts.get(id) || []).find((owner) => owner.startsWith('camera.'));
        return { id, name: clearText(st && st.a && st.a.friendly_name, 80) || id, ...(camera ? { camera } : {}) };
      });
    },
    /** The path of a person's picture (avatar.js), or null. */
    personPicture(id) {
      const st = /^person\.[a-z0-9_]+$/.test(id) && !withheldNow().has(id) ? states.get(id) : null; // a hidden person has no picture either
      return st ? avatarPath(st.a && st.a.entity_picture) : null;
    },
    /** The mark of the cover a player has now (cover.js), or null. */
    playerCover(id) {
      const st = withheldNow().has(id) ? null : states.get(id); // a hidden player has no cover either
      return st ? coverMark(st.a) : null;
    },
    /** The UniFi and Zigbee map (network.js): opaque ids, no addresses. */
    network: () => (((state === 'connected' && !fresh) || stands()) && netRegistry ? buildNetwork(netRegistry, states, now()) : null),
    /** Read commands still waiting for an answer (tests: nothing may be left behind). */
    pendingCommands: () => waiting.size,
    /** Send every state again (for example after the household hid or showed a person). */
    resend() {
      if (state === 'connected' && !fresh) queue({ reset: true });
    },
    /** fn({ reset, set, remove }) after each batch; returns a function that stops it. */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
