// Somebody rings: which entity tells it, which camera looks at the door, and whether a new state is a ring. Pure.
import { nameText } from './util.js';

/** How long the picture of the door stays by itself. */
export const RING_MS = 60_000;
/** The sound: this many times, this far apart. */
export const RING_TIMES = 3;
export const RING_GAP_MS = 4000;
// A ring older than this is not shown: Home Assistant restarted, or this device was away for a while.
const FRESH_MS = 2 * 60_000;
const BELL = /(door_?bell|deurbel|visitor|bezoeker|_ring(ing)?$|ding)/;

const own = (cfg, key) => (cfg.doorbell || {})[key];

/** The doorbell: the household's choice (null: none), or the first event that Home Assistant calls a doorbell. */
export function bellOf(states, cfg) {
  if (own(cfg, 'bell') !== undefined) return own(cfg, 'bell');
  return Object.keys(states).filter((id) => id.startsWith('event.') && states[id].a && states[id].a.device_class === 'doorbell').sort()[0] || null;
}

/** What Home Assistant calls a doorbell while the household chose something else: that may be why nothing rings. */
export function bellBeside(states, cfg) {
  const found = own(cfg, 'bell') ? bellOf(states, {}) : null;
  return found && found !== own(cfg, 'bell') ? found : null;
}

/** The camera at the door: the household's choice, or the one of the doorbell's own device. Null when this screen may not see it. */
export function bellCamera(d, cfg, bell) {
  const seen = (id) => (id && d.cameras && d.cameras[id] ? id : null);
  if (own(cfg, 'camera') !== undefined) return seen(own(cfg, 'camera'));
  const { entities = {}, bells = {} } = d.ha || {};
  const device = bell && (bells[bell] || (entities[bell] && entities[bell].device));
  const same = device && Object.keys(entities).find((id) => id.startsWith('camera.') && entities[id].device === device);
  return seen(same);
}

/**
 * When somebody rang, in ms, or null when this change is no ring now. An event's state is the time it happened;
 * a sensor (`binary_sensor`) goes on. `before` is the state this screen knew, if any.
 */
export function rangAt(before, st, now = Date.now()) {
  if (!st || (before && before.s === st.s)) return null;
  if (st.s === 'on') return before && before.s === 'off' ? now : null;
  const at = /^\d{4}-/.test(st.s) ? Date.parse(st.s) : NaN;
  if (!Number.isFinite(at) || Math.abs(now - at) > FRESH_MS) return null;
  // A doorbell can report more than a ring; an event of another kind only happens when it happens.
  const { device_class: cls, event_type: type } = st.a || {};
  return cls === 'doorbell' && type && type !== 'ring' ? null : at;
}

/**
 * What a person can choose from: the events the backend names, with the camera of the same device, and the sensors
 * that look like a doorbell. The most likely ones first.
 */
export function bellChoices(states, helpers = []) {
  const events = helpers.filter((x) => x && typeof x.id === 'string' && x.id.startsWith('event.'))
    .map((x) => ({ id: x.id, name: nameText(x.name) || x.id, ...(x.camera ? { camera: x.camera } : {}) }));
  const sensors = Object.keys(states).filter((id) => id.startsWith('binary_sensor.') && BELL.test(id))
    .map((id) => ({ id, name: nameText(states[id].a && states[id].a.friendly_name) || id }));
  const likely = (x) => Number(BELL.test(x.id));
  return [...events, ...sensors].sort((a, b) => likely(b) - likely(a) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
