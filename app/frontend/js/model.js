// Pure helpers over the normalized dashboard data. The views never read raw
// payloads, so Phase 2 only has to produce this same shape from Home Assistant.
import { clamp } from './util.js';
import { layoutFloor } from './art/planlayout.js';
import { netSources, EV_SLOTS } from './config.js';
import { LOOK_ICONS, lookOutside } from './plan.js';

/** The area an entity belongs to: its own, or else the area of its device. */
export const entityArea = (ha, e) => e.area || (e.device && ha.devices[e.device] ? ha.devices[e.device].area : null) || null;

/**
 * What a room shows: the entities of its linked areas plus the ones added by
 * hand. Diagnostic, hidden and disabled entities are left out. Linked areas
 * and added entities that do not exist are reported, not silently dropped.
 */
export function roomEntities(d, roomConfig) {
  const { ha } = d;
  const linked = roomConfig.areas.filter((id) => ha.areas[id]);
  const list = [];
  let filtered = 0;
  Object.keys(ha.entities).forEach((id) => {
    const e = ha.entities[id];
    const area = entityArea(ha, e);
    const inArea = linked.includes(area);
    if (!inArea && !roomConfig.include.includes(id)) return;
    if (e.category || e.hidden || e.disabled) {
      filtered += 1;
      return;
    }
    const via = e.byName ? 'name' : e.area ? 'area' : 'device';
    list.push({ id, kind: e.kind, area, via: inArea ? via : 'manual', excluded: roomConfig.exclude.includes(id) });
  });
  return {
    list,
    filtered,
    missingAreas: roomConfig.areas.filter((id) => !ha.areas[id]),
    missingEntities: roomConfig.include.filter((id) => !ha.entities[id]),
  };
}

const MOTION_RANK = { now: 2, recent: 1 };
/**
 * A room's motion from all its sensors. Motion sensors decide; occupancy and
 * presence (held) count only in a room without one, because they stay on for
 * minutes after the movement and would say "motion now" long after it stopped.
 */
function roomMotion(d, shown) {
  const all = shown.filter((e) => e.kind === 'motion').map((e) => d.ha.entities[e.id]);
  const moving = all.filter((e) => !e.held);
  const used = moving.length ? moving : all;
  const best = used.reduce((top, e) => ((MOTION_RANK[e.motion] || 0) > (MOTION_RANK[top && top.motion] || 0) ? e : top), used[0]);
  return { state: best ? best.motion || null : null, history: best ? best.history : undefined };
}

/** What the household's choice of how a room looks changes: its icon, and whether it is outside. */
function lookOf(def, look) {
  if (!look) return {};
  const outside = lookOutside(look);
  const icon = LOOK_ICONS[look] || (def && def.icon) || 'home';
  return { look, icon, outdoor: outside === null ? Boolean(def && def.outdoor) : outside };
}

/** Rebuild d.floors and d.rooms from the configuration and the registries. */
export function applyConfig(d, cfg) {
  // Per-entity options (read-only, ignore when unavailable), for the views and summaries.
  d.entityOptions = cfg.entities || {};
  const all = {};
  const floors = cfg.floors.map((fl) => {
    const rooms = fl.rooms.map((id) => {
      const found = roomEntities(d, cfg.rooms[id]);
      const shown = found.list.filter((e) => !e.excluded);
      const refs = (kind) => shown.filter((e) => e.kind === kind).map((e) => e.id);
      // A room can have several doors and windows: an open one counts, then one that does not answer.
      const doors = refs('door').map((ref) => d.ha.entities[ref].door).filter(Boolean);
      const door = doors.find((x) => x.open) || doors.find((x) => x.unknown) || doors[0];
      const motion = roomMotion(d, shown);
      const tempRef = refs('temp').filter((ref) => !coldInside(ref, d.ha.entities[ref]))[0];
      const temp = d.ha.entities[tempRef];
      // One sensor of each kind: the room's own temperature, and the first one that measures the rest.
      const air = [['temp', tempRef], ...['humidity', 'co2'].map((kind) => [kind, refs(kind).find((ref) => Number.isFinite(d.ha.entities[ref][kind]))])]
        .map(([kind, ref]) => ({ id: ref, kind, value: ref && d.ha.entities[ref][kind] })).filter(({ value }) => Number.isFinite(value));
      all[id] = {
        icon: 'door',
        size: [3, 3],
        ...d.roomDefs[id],
        ...lookOf(d.roomDefs[id], cfg.rooms[id].look),
        label: cfg.rooms[id].label,
        pos: cfg.rooms[id].pos,
        floor: fl.id,
        lights: refs('light'),
        switches: refs('switch'),
        climate: refs('climate'),
        speakers: refs('speaker'),
        cameras: refs('camera'),
        scenes: refs('scene'),
        door,
        motion: motion.state,
        history: motion.history,
        temp: temp ? temp.temp : undefined,
        air,
        missingAreas: found.missingAreas,
        missingEntities: found.missingEntities,
      };
      return all[id];
    });
    layoutFloor(rooms, fl.parts);
    return { ...d.floorDefs[fl.id], id: fl.id, label: fl.label, rooms: [...fl.rooms], parts: fl.parts || [] };
  });
  Object.assign(d, { rooms: all, floors });
}

/**
 * The floor the home screen shows: the one chosen, else the ground floor. That
 * is the lowest level from 0 up in Home Assistant with a room indoors; without
 * levels, the first floor in the household's order with a room indoors. Never by
 * id: a floor made by hand can have the same id as one of the demo's.
 */
export function shownFloor(d, chosen = null) {
  const picked = d.floors.find((fl) => fl.id === chosen);
  if (picked) return picked;
  const indoors = d.floors.filter((fl) => fl.rooms.some((id) => !d.rooms[id].outdoor));
  const ground = indoors.filter((fl) => Number.isFinite(fl.level) && fl.level >= 0).sort((a, b) => a.level - b.level)[0];
  return ground || indoors[0] || d.floors[0];
}

export function lightState(d, id) {
  const l = d.lights[id];
  if (!l.reachable || (l.feed && !d.switches[l.feed].on)) return 'unavailable';
  return l.on ? 'on' : 'off';
}

/** An entity the household chose to ignore while it is unavailable: shown greyed, never a warning. */
export const ignoredOffline = (d, id) => Boolean(d.entityOptions && d.entityOptions[id] && d.entityOptions[id].ignoreOffline);
/** An entity that is shown but never switched from the dashboard. */
const COLD = /freezer|fridge|refrigerator|vriezer|vrieskist|koelkast|koeling/i;
/** A sensor in a freezer or fridge, by its id or name and a reading no room has: not the temperature of the room it stands in. */
const coldInside = (id, e) => Number.isFinite(e.temp) && e.temp < 10 && COLD.test(`${id} ${(e.name && e.name.text) || e.name || ''}`);

/** The lights of every room that is outside. */
export const outsideLights = (d) => Object.values(d.rooms || {}).filter((room) => room.outdoor).flatMap((room) => room.lights);
export const readOnlyEntity = (d, id) => Boolean(d.entityOptions && d.entityOptions[id] && d.entityOptions[id].readOnly);
/** A script of Home Assistant; it is shown and started like a scene. */
export const isScript = (id) => String(id).startsWith('script.');
/** The scenes and scripts a person made a button of (settings): all of them, or those of a room. */
export const chosenScenes = (d, ids = Object.keys(d.scenes || {})) => ids
  .filter((id) => d.scenes && d.scenes[id] && d.entityOptions && d.entityOptions[id] && d.entityOptions[id].commands && !readOnlyEntity(d, id));

export function roomSummary(d, id) {
  const room = d.rooms[id];
  const states = room.lights.map((lid) => lightState(d, lid));
  const unavailable = room.lights.filter((lid, i) => states[i] === 'unavailable' && !ignoredOffline(d, lid)).length;
  const doorOpen = Boolean(room.door && room.door.open);
  const missing = room.missingAreas.length + room.missingEntities.length;
  return {
    on: states.filter((s) => s === 'on').length,
    total: states.length,
    unavailable,
    available: states.filter((s) => s !== 'unavailable').length,
    doorOpen,
    doorUnknown: Boolean(room.door && room.door.unknown),
    missing,
    attention: unavailable > 0 || doorOpen || missing > 0,
  };
}

/** What the heating, or the air conditioning, does as a whole; 'unavailable' when none of it answers, null in a house without. */
function together(list) {
  if (!list.length) return null;
  if (list.some((c) => c.on)) return 'on';
  return list.every((c) => c.unavailable) ? 'unavailable' : 'off';
}

export const BATTERY_LOW = 20; // percent
export const OPEN_LONG_S = 30 * 60;
export const GONE_LONG_S = 15 * 60;
const URGENT = ['alarm', 'problem', 'open', 'battery', 'gone'];
const FIXED_KINDS = ['light', 'switch', 'climate', 'door', 'motion', 'temp', 'humidity', 'co2']; // a speaker, a camera or a scene comes and goes

/**
 * What needs a look, the most urgent first: a danger or a problem a sensor reports, a door or window open for long, a
 * battery that is nearly empty, a device that stopped answering. roomOf(area) gives the room it is in, or null.
 * An item: { id, kind, cls, name, part, level, since, room, quiet }. A sensor without an answer reports nothing.
 */
export function attention(d, roomOf = () => null, now = Date.now() / 1000) {
  const option = (id, key) => Boolean(d.entityOptions && d.entityOptions[id] && d.entityOptions[id][key]);
  const items = [];
  const add = (id, kind, area, more) => items.push({ id, kind, room: area ? roomOf(area) : null, quiet: option(id, 'quiet'), ...more });
  Object.entries(d.watch || {}).forEach(([id, w]) => {
    const about = { cls: w.cls, name: w.name, nameKey: w.nameKey, part: w.part || null };
    if (w.cls !== 'battery') { if (w.on) add(id, w.cls === 'problem' ? 'problem' : 'alarm', w.area, about); }
    else if (w.on || w.level < BATTERY_LOW) add(id, 'battery', w.area, { ...about, level: w.level });
  });
  const seen = new Set();
  Object.entries((d.ha && d.ha.entities) || {}).forEach(([id, e]) => {
    if (e.kind === 'door' && e.door && e.door.open && e.openAt && now - e.openAt >= OPEN_LONG_S) add(id, 'open', e.area, { name: e.name, since: e.openAt });
    if (!e.goneAt || now - e.goneAt < GONE_LONG_S || !FIXED_KINDS.includes(e.kind) || !e.area || !roomOf(e.area) || option(id, 'ignoreOffline')) return;
    const device = e.device && d.ha.devices[e.device];
    if (seen.has(e.device || id)) return; // one line per device
    seen.add(e.device || id);
    add(id, 'gone', e.area, { name: device ? device.name : e.name, since: e.goneAt });
  });
  const level = (item) => (Number.isFinite(item.level) ? item.level : 0);
  return items.sort((a, b) => URGENT.indexOf(a.kind) - URGENT.indexOf(b.kind) || level(a) - level(b) || String(a.name).localeCompare(String(b.name)));
}

export function homeSummary(d) {
  const ids = Object.keys(d.rooms);
  const unique = (key) => [...new Set(ids.reduce((all, id) => all.concat(d.rooms[id][key]), []))];
  const lightIds = unique('lights');
  const lights = lightIds.map((id) => lightState(d, id));
  const climate = unique('climate').map((id) => d.climate[id]);
  return {
    doorsOpen: ids.filter((id) => d.rooms[id].door && d.rooms[id].door.open),
    doors: ids.filter((id) => d.rooms[id].door),
    doorsUnknown: ids.filter((id) => d.rooms[id].door && d.rooms[id].door.unknown),
    motionNow: ids.filter((id) => d.rooms[id].motion === 'now'),
    lights: lights.length,
    lightsOn: lights.filter((s) => s === 'on').length,
    unreachable: lightIds.filter((id, i) => lights[i] === 'unavailable' && !ignoredOffline(d, id)).length,
    ac: together(climate.filter((c) => c.kind === 'ac')),
    heating: together(climate.filter((c) => c.kind === 'heating')),
  };
}

const withSource = (list, src) => list.map((item) => ({ ...item, src }));

/**
 * The nodes and devices one network view shows. "All" merges the configured
 * sources. The Zigbee coordinator is also a UniFi client; Home Assistant knows
 * it as one device, so it appears once, as the root of the Zigbee devices.
 */
/** The configured sources Home Assistant has; in the demo, every configured one. */
export const netPresent = (d, cfg) => netSources(cfg).filter((src) => !d.network.present || d.network.present[src]);

export function netModel(d, cfg, view, siteId) {
  const sources = netPresent(d, cfg);
  const site = d.network.bySite[siteId] || Object.values(d.network.bySite)[0];
  if (!sources.length) return { view, sources: [], wan: null, nodes: [], devices: [], active: [] };
  const zb = d.network.zigbee;
  const only = sources.length === 1 ? sources[0] : null;
  const kind = view === 'all' && only ? only : view;
  if (kind === 'unifi') {
    return { view, sources: ['unifi'], wan: site.wan, nodes: withSource(site.nodes, 'unifi'), devices: withSource(site.devices, 'unifi'), active: site.active };
  }
  if (kind === 'zigbee') {
    return { view, sources: ['zigbee'], wan: null, nodes: withSource(zb.nodes, 'zigbee'), devices: withSource(zb.devices, 'zigbee'), active: [] };
  }
  const shared = site.devices.some((v) => v.id === zb.coordinatorDevice);
  const root = { ...zb.nodes[0], nameKey: 'zb.network', link: 'wired', src: shared ? 'both' : 'zigbee' };
  return {
    view,
    sources: ['unifi', 'zigbee'],
    wan: site.wan,
    nodes: [...withSource(site.nodes, 'unifi'), root],
    devices: [
      ...withSource(site.devices.filter((v) => v.id !== zb.coordinatorDevice), 'unifi'),
      ...zb.devices.map((v) => ({ ...v, src: 'zigbee', node: root.id })),
    ],
    active: site.active,
  };
}

export function netStats(model) {
  const online = model.devices.filter((v) => v.online);
  const band = (name) => online.filter((v) => v.band === name).length;
  const from = (src) => model.devices.filter((v) => v.src === src).length;
  const battery = model.devices.filter((v) => v.battery !== undefined);
  return {
    online: online.length,
    offline: model.devices.length - online.length,
    wired: band('wired'),
    g5: band('g5'),
    g24: band('g24'),
    unknown: band('unknown'),
    unifi: from('unifi'),
    zigbee: from('zigbee'),
    battery: battery.length,
    lowBattery: battery.filter((v) => v.battery < 15).length,
    nodes: model.nodes.length,
  };
}

const UNAVAILABLE = ['unavailable', 'unknown', '', null, undefined];
const TO_KILO = { W: 0.001, kW: 1, Wh: 0.001, kWh: 1, MWh: 1000 };
const TO_MINUTES = { s: 1 / 60, min: 1, h: 60 };

/**
 * Normalized EV charging statistics for the configured entities. A statistic
 * without an entity, or one the user hid, is absent. A configured entity that
 * does not exist gives { error: 'missing' }; one without a usable state gives
 * { error: 'unavailable' }. Nothing is ever reported as zero by default.
 */
export function evStats(d, cfg) {
  const out = {};
  EV_SLOTS.forEach((slot) => {
    const id = cfg.ev.map[slot];
    if (!id || cfg.ev.hide.includes(slot)) return;
    const e = d.ev.entities[id];
    if (!e) {
      out[slot] = { id, error: 'missing' };
      return;
    }
    if (slot === 'status') {
      out[slot] = UNAVAILABLE.includes(e.state) ? { id, error: 'unavailable' } : { id, charging: e.cls === 'binary' ? e.state === 'on' : e.state === 'charging' };
      return;
    }
    const value = Number(e.state);
    if (UNAVAILABLE.includes(e.state) || !Number.isFinite(value)) {
      out[slot] = { id, error: 'unavailable' };
    } else if (slot === 'power' || slot === 'energy') {
      const factor = TO_KILO[e.unit];
      out[slot] = factor === undefined ? { id, error: 'unavailable' } : { id, value: value * factor };
    } else if (slot === 'duration') {
      const factor = TO_MINUTES[e.unit];
      out[slot] = factor === undefined ? { id, error: 'unavailable' } : { id, minutes: Math.round(value * factor) };
    } else if (slot === 'cost') {
      out[slot] = { id, value, currency: e.unit };
    } else {
      out[slot] = { id, value };
    }
  });
  return out;
}

/** What a climate unit is doing right now, as a translation-key suffix. */
export function acPhase(c) {
  if (!c.on) return 'off';
  // Home Assistant says what the device is doing; that wins over a guess from the temperatures.
  if (c.action === 'heating' || c.action === 'cooling') return c.target === undefined ? 'on' : c.action;
  if (c.action === 'idle' && c.settable !== false) return 'reached';
  if (c.settable === false) return 'on';
  if (c.mode === 'heat') return c.current < c.target ? 'heating' : 'reached';
  if (c.mode === 'cool') return c.current > c.target ? 'cooling' : 'reached';
  return ['auto', 'dry', 'fan'].includes(c.mode) ? c.mode : 'on'; // a mode without words of its own (heat_cool) is just on
}

// Mock commands. In Phase 2 these become allowlisted service calls on the backend.
export const commands = {
  toggleClimate(d, id) {
    d.climate[id].on = !d.climate[id].on;
  },
  /** Works for every climate unit with a settable target, AC and heating alike. */
  setTarget(d, id, value) {
    const c = d.climate[id];
    if (c.settable === false) return;
    const stepped = Math.round(Number(value) / c.step) * c.step;
    if (Number.isFinite(stepped)) c.target = clamp(stepped, c.min, c.max);
  },
  setAcMode(d, id, mode) {
    if (['auto', 'cool', 'dry', 'heat', 'fan'].includes(mode)) {
      d.climate[id].mode = mode;
      d.climate[id].on = true;
    }
  },
  setAcFan(d, id, fan) {
    if (['auto', 'low', 'medium', 'high'].includes(fan)) d.climate[id].fan = fan;
  },
  toggleAcPreset(d, id, preset) {
    const { presets } = d.climate[id];
    if (preset in presets) presets[preset] = !presets[preset];
  },
  toggleSwitch(d, id) {
    if (readOnlyEntity(d, id)) return;
    d.switches[id].on = !d.switches[id].on;
  },
  /** Returns false when the light cannot be reached, so the UI can say so. */
  toggleLight(d, id) {
    if (lightState(d, id) === 'unavailable' || readOnlyEntity(d, id)) return false;
    d.lights[id].on = !d.lights[id].on;
    return true;
  },
  /** Brightness in percent. Live, the lamp itself says when it is on; the demo switches it on at once. */
  dimLight(d, id, value) {
    const v = Math.round(Number(value));
    if (!d.lights[id].dims || !Number.isFinite(v) || lightState(d, id) === 'unavailable' || readOnlyEntity(d, id)) return false;
    d.lights[id].brightness = Math.min(100, Math.max(1, v));
    if (!d.live) d.lights[id].on = true;
    return true;
  },
  setRoomLights(d, roomId, on) {
    d.rooms[roomId].lights.forEach((id) => {
      if (lightState(d, id) !== 'unavailable' && !readOnlyEntity(d, id)) d.lights[id].on = on;
    });
  },
  allLightsOff(d) {
    Object.keys(d.lights).forEach((id) => {
      if (!readOnlyEntity(d, id)) d.lights[id].on = false;
    });
  },
  setClimateKind(d, kind, on) {
    Object.keys(d.climate).forEach((id) => {
      if (d.climate[id].kind === kind && !readOnlyEntity(d, id)) d.climate[id].on = on;
    });
  },
  setOutside(d, on) {
    d.tonight.outside = on;
    Object.values(d.rooms).forEach((room) => {
      if (room.outdoor) room.lights.forEach((id) => {
        if (lightState(d, id) !== 'unavailable' && !readOnlyEntity(d, id)) d.lights[id].on = on;
      });
    });
  },
  toggleZone(d, id) {
    d.irrigation.running = d.irrigation.running === id ? null : id;
  },
};
