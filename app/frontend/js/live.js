// Live mode: turns the backend's Home Assistant registry and states into the
// same data shape as the demo fixture (see model.js), so the views do not
// change. Areas become rooms and Home Assistant floors become floors. Names
// come from Home Assistant as literal text (lit), not translation keys.
//
// Read-only: nothing here sends anything. Parts that are not live yet
// (watering) are left out by the views.

import { attempt } from './attempt.js';
import { emptyNetwork } from './network-live.js';
import { nameText } from './util.js';

/** A name that is shown as is, not looked up as a translation key. */
export const lit = (text) => ({ text: String(text) });

const DOOR = ['door', 'window', 'opening', 'garage_door'];
const MOTION = ['motion', 'occupancy', 'presence'];
// What the attention card watches besides the rooms (attention, model.js): batteries, and sensors that report a danger or a problem.
const WATCHED = ['smoke', 'carbon_monoxide', 'gas', 'moisture', 'safety', 'problem', 'battery'];
const isWatched = (id, cls) => (id.startsWith('binary_sensor.') ? WATCHED.includes(cls) : id.startsWith('sensor.') && cls === 'battery');
const OFF = ['unavailable', 'unknown'];
// A person state that names no zone: Home Assistant's own two and what a broken tracker sends.
const NO_VALUE = /^(unavailable|unknown|none|null|undefined|nan|[-+]?inf(inity)?)?$/i;
const RECENT_S = 10 * 60;

// media_player supported_features bits (Home Assistant MediaPlayerEntityFeature).
// Home Assistant's media player states (2026.11.1 MediaPlayerState) in the card's words; anything else is unavailable.
const PLAYER = { playing: 'playing', buffering: 'playing', paused: 'paused', idle: 'idle', on: 'idle', off: 'off', standby: 'off' };
const FEATURE = { play: 16384 | 1, prev: 16, next: 32, volume: 4, stop: 4096, group: 524288, media: 512 };

// An icon for a room from words in its area's name (English and Dutch).
const ROOM_ICONS = [
  ['bed', /bed|sleep|slaap|kinderkamer|nursery|logeer|guest/],
  ['bath', /bath|badkamer|toilet|\bwc\b|shower|douche/],
  ['washer', /laundry|utility|wasruimte|washok|bijkeuken/],
  ['utensils', /kitchen|keuken/],
  ['sofa', /living|lounge|woonkamer|zitkamer|huiskamer/],
  ['laptop', /office|study|kantoor|werkkamer|studeer/],
  ['stairs', /hall|landing|stair|\bentr|\bgang\b|\bhal\b|overloop|\btrap/],
  ['car', /garage|carport|driveway|oprit/],
  ['sun', /patio|terrace|balcon|balkon|terras|veranda/],
  ['tree', /garden|yard|tuin/],
];
/** A room icon from its name; a plain house when nothing matches (never a door: it reads as a door sensor). */
const OUTSIDE = /outside|outdoor|garden|yard|patio|terrace|balcony|driveway|carport|buiten|tuin|terras|balkon|oprit/i;
/** Whether a room is outside, from its name or its floor's: the evening card switches the lights there. */
export const isOutside = (...names) => names.some((name) => OUTSIDE.test(String(name || '')));

export function roomIcon(name) {
  const text = String(name || '').toLowerCase();
  const hit = ROOM_ICONS.find(([, re]) => re.test(text));
  return hit ? hit[0] : 'home';
}

/** Home Assistant's name for a climate mode as the screen has it. */
const modeName = (mode) => (mode === 'fan_only' ? 'fan' : mode);

/** What the dashboard does with an entity, or null when it shows nothing for it. */
export function kindOf(id, attrs) {
  const attributes = attrs || {}; // Home Assistant may send no attributes at all
  const domain = id.split('.')[0];
  const cls = attributes.device_class;
  if (domain === 'light' || domain === 'switch' || domain === 'climate') return domain;
  if (domain === 'media_player') return 'speaker';
  if (domain === 'camera') return domain;
  if (domain === 'scene' || domain === 'script') return 'scene'; // a script is a button like a scene
  if (domain === 'binary_sensor' && DOOR.includes(cls)) return 'door';
  if (domain === 'binary_sensor' && MOTION.includes(cls)) return 'motion';
  if (domain === 'sensor' && cls === 'temperature') return 'temp';
  return null;
}

// The name Home Assistant shows (friendly_name: device and entity name together); the registry's own
// name is often only the part after the device's name ("Indicator 1").
export const nameOf = (entity, state) => nameText(state && state.a && state.a.friendly_name) || nameText(entity.name) || entity.id;

/** The name without its device's name in front, for a tile under that device's heading; null when it has none. */
export function shortName(full, device) {
  if (!device || !full.toLowerCase().startsWith(device.toLowerCase())) return null;
  if (!/[\s\-–:·|/]/.test(full.charAt(device.length))) return null; // the whole word: "Desk clocks" is another name
  const rest = full.slice(device.length).replace(/^[\s\-–:·|/]+/, '');
  return rest && rest !== full ? rest : null;
}
/**
 * The area a speaker, scene or script is named after, for one that has none in Home Assistant: a speaker group or a
 * scene has no device, and a speaker is often only called "Kitchen". A speaker's name is the area's name as a
 * whole; a scene's name starts with it ("Kitchen - Cooking").
 */
export function areaByName(kind, name, areas) {
  const same = (a) => String(a.name || '').trim().toLowerCase() === name.trim().toLowerCase();
  if (kind === 'speaker') return areas.find(same) || null;
  if (kind !== 'scene') return null;
  return areas.filter((a) => shortName(name, String(a.name || ''))).sort((a, b) => b.name.length - a.name.length)[0] || null;
}
const usable = (st) => Boolean(st) && !OFF.includes(st.s);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * A state as a number, or undefined. Strict: Number('') and Number(' ') are 0 and
 * Number('0x10') is 16, but none of those is a reading.
 */
export const numeric = (s) => {
  if (typeof s !== 'string' || !/^\s*-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(s)) return undefined;
  const v = Number(s);
  return Number.isFinite(v) ? v : undefined;
};

/**
 * Replace the Home Assistant parts of d with the registry and states. Floors
 * are ordered by level; areas without a floor go on one more floor at the end.
 */
export function buildLive(d, registry, states) {
  const floors = [...registry.floors].sort((a, b) => (a.level ?? 99) - (b.level ?? 99));
  d.floorDefs = {};
  floors.forEach((fl) => {
    const name = lit(nameText(fl.name) || fl.id);
    d.floorDefs[fl.id] = { nameKey: name, tabKey: name, rooms: [], level: Number.isFinite(fl.level) ? fl.level : null };
  });
  d.roomDefs = {};
  d.ha = { areas: {}, devices: {}, entities: {}, people: {}, bells: {} };
  d.watch = {};
  d.lights = {};
  d.switches = {};
  d.climate = {};
  d.speakers = {};
  d.cameras = {};
  d.scenes = {};
  d.tempGroups = [];
  Object.entries(registry.deviceNames || {}).forEach(([id, name]) => {
    d.ha.devices[id] = { name: String(name), nameKey: lit(name) };
  });
  registry.areas.forEach((a) => {
    const name = nameText(a.name) || a.id;
    d.ha.areas[a.id] = { nameKey: lit(name) };
    const floor = a.floor && d.floorDefs[a.floor] ? a.floor : 'floor_other';
    const floorName = d.floorDefs[floor] && d.floorDefs[floor].nameKey;
    d.roomDefs[a.id] = { nameKey: lit(name), icon: roomIcon(name), outdoor: isOutside(name, floorName && floorName.text), size: [3, 3], areas: [a.id] };
    if (!d.floorDefs[floor]) d.floorDefs[floor] = { nameKey: 'floor.other', tabKey: 'floor.other', rooms: [] };
    d.floorDefs[floor].rooms.push(a.id);
  });
  Object.keys(d.floorDefs).forEach((id) => {
    if (!d.floorDefs[id].rooms.length) delete d.floorDefs[id];
  });
  // Home Assistant without a single area: one empty floor, or there would be nothing to draw.
  if (!Object.keys(d.floorDefs).length) d.floorDefs.floor_other = { nameKey: 'floor.other', tabKey: 'floor.other', rooms: [] };
  registry.entities.forEach((e) => attempt(`entity/${e.id}`, () => {
    const st = states[e.id];
    // A hidden person's state stays in the backend; the settings still list them by their registry name.
    if (e.domain === 'person') d.ha.people[e.id] = e.name || null;
    if (e.domain === 'event') d.ha.bells[e.id] = e.device || null; // a doorbell, with the device its camera may be on
    const cls = st && st.a && st.a.device_class;
    if (!e.hidden && !e.phone && isWatched(e.id, cls)) {
      const full = nameOf(e, st);
      const owner = e.device && d.ha.devices[e.device] ? d.ha.devices[e.device].name : null;
      d.watch[e.id] = { cls, name: owner || full, part: owner ? shortName(full, owner) : null, area: e.area };
    }
    const kind = kindOf(e.id, st && st.a);
    if (!kind || e.hidden || e.category) return;
    // Occupancy and presence stay on for minutes after the movement (a motion sensor's own hold).
    const held = kind === 'motion' && st.a.device_class !== 'motion';
    const name = nameOf(e, st);
    const device = e.device && d.ha.devices[e.device] ? e.device : null;
    const short = device ? shortName(name, d.ha.devices[device].name) : null;
    const named = e.area ? null : areaByName(kind, name, registry.areas);
    d.ha.entities[e.id] = { kind, area: named ? named.id : e.area, ...(named ? { byName: true } : {}), name, ...(device ? { device } : {}), ...(short ? { short } : {}), ...(e.group === true ? { group: true } : {}), ...(held ? { held: true } : {}) };
  }));
  // Not live yet: no camera event in a real house. The network
  // starts empty, not as the demo's, until the backend's map arrives.
  d.live = true;
  d.tonight = { outside: false, stringLights: false, ...sunTimes(states && states['sun.sun']) }; // never the demo's sunset
  d.network = emptyNetwork();
  d.people = [];
  d.camera = { roomId: null };
  d.weather = null;
  d.weathers = {};
  // Home Assistant can know a device before it has a state, or without ever giving one: it is there, and unavailable.
  removeStates(d, Object.keys(d.ha.entities).filter((id) => !states[id]));
  applyStates(d, states);
}

/**
 * A person as the dashboard shows them: their name and the zone they are in,
 * nothing else. Home Assistant's person state is home, not_home or the name of
 * another zone; the backend sends no coordinates.
 */
export function personOf(id, st) {
  const s = st && st.s;
  const name = nameText(st && st.a && st.a.friendly_name) || id.split('.')[1];
  // The picture itself comes from the backend (/api/ha/avatar); the state only says there is one.
  const base = { id, nameKey: lit(name), picture: Boolean(st && st.a && st.a.picture === true) };
  if (s === 'home') return { ...base, state: 'home' };
  if (s === 'not_home') return { ...base, state: 'away' };
  if (typeof s !== 'string' || NO_VALUE.test(s.trim())) return { ...base, state: 'unknown' };
  return { ...base, state: 'zone', zoneKey: lit(s) };
}

function setPerson(d, id, st) {
  const p = personOf(id, st);
  const at = d.people.findIndex((x) => x.id === id);
  if (at < 0) d.people.push(p);
  // A state without a name (a removed person) keeps the name shown so far.
  else d.people[at] = nameText(st && st.a && st.a.friendly_name) ? p : { ...p, nameKey: d.people[at].nameKey };
  d.people.sort((a, b) => a.nameKey.text.localeCompare(b.nameKey.text));
}

const GONE = Object.freeze({ s: 'unavailable', a: Object.freeze({}) });

/** The lowest and highest target temperature. A range no heater has (the wrong way round, thousands of degrees) is not used. */
function targetRange(a) {
  const [min, max] = [num(a.min_temp) ?? 7, num(a.max_temp) ?? 35];
  return max > min && max - min <= 200 ? { min, max } : { min: 7, max: 35 };
}

/** Update every live entity from the states (all of them, or the ones that changed). */
/**
 * The temperature, brightness or volume picked on the screen stays there until its command is answered: a slow device
 * still reports the old one meanwhile. Returns a function that ends it, unless a newer pick has taken over.
 */
export function pickTarget(d, id, target) {
  const pick = { target };
  d.picked = { ...d.picked, [id]: pick };
  return () => { if (d.picked[id] === pick) delete d.picked[id]; };
}

// Home Assistant's weather conditions (its weather integration, 2026.12.3). Another word is left out.
export const CONDITIONS = ['clear-night', 'cloudy', 'exceptional', 'fog', 'hail', 'lightning', 'lightning-rainy', 'partlycloudy', 'pouring', 'rainy', 'snowy', 'snowy-rainy', 'sunny', 'windy', 'windy-variant'];

/** The weather now. With several sources: Home Assistant's own for the home if it works, else the first that does. */
function setWeather(d, id, st) {
  d.weathers = { ...d.weathers, [id]: st };
  const own = (x) => (x === 'weather.forecast_home' ? 0 : 1);
  const from = Object.keys(d.weathers).filter((x) => usable(d.weathers[x])).sort((a, b) => own(a) - own(b) || (a < b ? -1 : 1))[0];
  const at = from && d.weathers[from];
  const temp = at && at.a ? num(at.a.temperature) : undefined;
  const known = at && CONDITIONS.includes(at.s);
  d.weather = at && (known || temp !== undefined)
    ? { temp: temp === undefined ? null : Math.round(temp), unit: at.a.temperature_unit === '°F' ? '°F' : '°C', conditionKey: known ? `weather.${at.s}` : null } : null;
}

export function applyStates(d, states, now = Date.now() / 1000) {
  const apply = (id, st) => {
    if (id.startsWith('person.')) return setPerson(d, id, st);
    if (id.startsWith('weather.')) return setWeather(d, id, st);
    const ok = usable(st);
    const on = ok && st.s === 'on';
    if (d.watch && d.watch[id]) Object.assign(d.watch[id], { on, level: ok ? numeric(st.s) : undefined });
    const e = d.ha.entities[id];
    if (!e) return undefined;
    const a = (st && st.a) || {};
    const nameKey = lit(e.name);
    e.goneAt = !ok && st && st.lc ? st.lc : null; // since when it does not answer
    if (e.kind === 'light') {
      const modes = Array.isArray(a.supported_color_modes) ? a.supported_color_modes : [];
      const pick = ok && d.picked && d.picked[id];
      d.lights[id] = {
        nameKey, on, reachable: ok, feed: null, dims: modes.some((m) => m !== 'onoff'),
        // In percent; Home Assistant gives 0 to 255, and nothing while the lamp is off.
        brightness: pick ? pick.target : (on && num(a.brightness) ? Math.max(1, Math.round(a.brightness / 2.55)) : null),
      };
    }
    else if (e.kind === 'switch') d.switches[id] = { nameKey, on, noteKey: ok ? 'switch.live' : 'light.state.unavailable' };
    else if (e.kind === 'climate') {
      const modes = Array.isArray(a.hvac_modes) ? a.hvac_modes.map(modeName) : [];
      d.climate[id] = {
        kind: modes.includes('cool') ? 'ac' : 'heating', nameKey, on: ok && st.s !== 'off', unavailable: !ok,
        mode: st && st.s !== 'off' ? modeName(st.s) : (modes.find((m) => m !== 'off') || 'heat'),
        current: num(a.current_temperature), target: ok && d.picked && d.picked[id] ? d.picked[id].target : num(a.temperature), ...targetRange(a),
        step: num(a.target_temp_step) > 0 ? a.target_temp_step : 0.5, settable: num(a.temperature) !== undefined, fan: a.fan_mode, presets: {},
        modes: modes.filter((m) => m !== 'off'), fans: Array.isArray(a.fan_modes) ? a.fan_modes.filter(nameText) : [], // only what this device can do
        // What the device does right now, and a low/high range for devices that keep one (heat_cool).
        action: ok && typeof a.hvac_action === 'string' ? a.hvac_action : null,
        range: num(a.target_temp_low) !== undefined && num(a.target_temp_high) !== undefined ? [a.target_temp_low, a.target_temp_high] : null,
      };
    } else if (e.kind === 'speaker') {
      const bits = Number(a.supported_features) || 0;
      // Managed by default: speakers and permanent groups, not TVs, boxes, account players or players Home Assistant only restored.
      const suggested = (e.group === true || a.device_class === 'speaker') && a.restored !== true;
      d.speakers[id] = {
        kind: e.group === true ? 'group' : 'speaker', suggested, nameKey, state: ok ? (PLAYER[st.s] || 'unavailable') : 'unavailable',
        titleKey: nameText(a.media_title) ? lit(a.media_title) : null, artistKey: nameText(a.media_artist) ? lit(a.media_artist) : null, art: null,
        volume: ok && d.picked && d.picked[id] ? d.picked[id].target : Math.round((num(a.volume_level) || 0) * 100),
        features: Object.keys(FEATURE).filter((f) => bits & FEATURE[f]),
      };
    } else if (e.kind === 'camera') {
      // idle, recording or streaming; the image itself comes from the backend (/api/ha/camera).
      d.cameras[id] = { nameKey, state: ok ? st.s : 'unavailable' };
    } else if (e.kind === 'scene') {
      // In its own room the room's name in front says nothing.
      const area = d.ha.areas[e.area];
      const short = area && shortName(e.name, area.nameKey.text);
      d.scenes[id] = { nameKey, shortKey: short ? lit(short) : null, reachable: ok, running: ok && st.s === 'running' };
    } else if (e.kind === 'door') {
      e.door = { nameKey, open: on, unknown: !on && !(st && st.s === 'off') }; // a sensor that does not answer never says "closed"
      e.openAt = on && st.lc ? st.lc : null;
    }
    else if (e.kind === 'motion') {
      e.since = ok && !on && st.lc ? st.lc : null; // when the movement stopped, for ageMotion
      e.motion = on ? 'now' : (e.since && now - e.since < RECENT_S ? 'recent' : null);
    }
    else if (e.kind === 'temp') e.temp = ok ? numeric(st.s) : undefined;
    return undefined;
  };
  // One entity that cannot be read is shown as unavailable; the others go on.
  Object.keys(states).forEach((id) => attempt(`entity/${id}`, () => apply(id, states[id]), () => apply(id, GONE)));
}

/** "Motion recently" ends RECENT_S after the movement stopped, also when nothing else changes. */
export function ageMotion(d, now = Date.now() / 1000) {
  Object.values(d.ha.entities).forEach((e) => {
    if (e.kind === 'motion' && e.motion === 'recent' && !(e.since && now - e.since < RECENT_S)) e.motion = null;
  });
}

/** Entities the stream says are gone: shown as unavailable, never silently kept as they were. */
export function removeStates(d, ids) {
  const gone = {};
  ids.forEach((id) => { gone[id] = GONE; });
  applyStates(d, gone);
}

const clock = (iso) => {
  const at = new Date(iso);
  return iso && !Number.isNaN(at.getTime()) ? { h: at.getHours(), m: at.getMinutes() } : null;
};
/** When the sun rises and sets, on this device's clock, from Home Assistant's sun entity; null without them. */
export const sunTimes = (state) => {
  const a = (state && state.a) || {};
  return { sunrise: clock(a.next_rising), sunset: clock(a.next_setting) };
};

const SUN = { above_horizon: 'above', below_horizon: 'below' };

/** The theme's sun state from Home Assistant's sun entity: above, below, or unavailable (light theme). */
export const sunFrom = (state) => SUN[state && state.s] || 'unavailable';
