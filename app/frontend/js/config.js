// The user's dashboard configuration: floors, rooms, links to Home Assistant
// areas and entities, card layout and optional features. Home Assistant stays
// the source of truth for areas, devices and entities; this only decides how
// they are grouped and presented.
//
// Phase 1 keeps it in this browser. Phase 2 moves it to the dashboard backend.
// Everything here is pure, so it runs in tests without a browser.

import { layoutFloor } from './art/planlayout.js';
import * as plot from './house.js';
import { MACHINES_MAX } from './machines.js';
import { PART_SIZES, PLAN_PARTS, PARTS_MAX, ROOM_LOOKS, freeSpot, gridPos, isFree, nudged, onGrid, resized, settle } from './plan.js';

export const CONFIG_VERSION = 1;
export const LABEL_MAX = 40;
export const CARDS = {
  home: ['attention', 'week', 'weather', 'lights', 'machines', 'music', 'irrigation', 'tonight'],
  energy: ['battery', 'balance', 'costs', 'consumption', 'utilities', 'ev'],
  network: ['stats', 'map', 'wan'],
};
/** Cards that came after v0.34. A configuration saved before one gets it once, in its usual place; hidden after that, it stays hidden (cardsSeen). */
export const NEW_CARDS = ['attention', 'weather', 'machines'];
/** Optional cards start hidden. */
const OFF_BY_DEFAULT = ['ev'];
/** Cards of the demo only: nothing is read from Home Assistant for them yet, and made-up values never stand between real ones. */
export const DEMO_CARDS = ['ev', 'irrigation'];
export const EV_SLOTS = ['status', 'power', 'energy', 'soc', 'duration', 'cost'];
/** Which kind of entity fits each EV statistic. */
export const EV_ACCEPTS = {
  status: ['status', 'binary'],
  power: ['power'],
  energy: ['energy'],
  soc: ['battery'],
  duration: ['duration'],
  cost: ['monetary'],
};
export const NET_SOURCES = ['unifi', 'zigbee'];
/**
 * Live power readings for the energy screen. 'auto' takes the sensor Home
 * Assistant's Energy settings name, null shows nothing, an id is the user's pick.
 */
export const ENERGY_SLOTS = ['solar', 'grid', 'house', 'battSoc', 'battPower'];
export const ENERGY_ACCEPTS = { solar: ['power'], grid: ['power'], house: ['power'], battSoc: ['battery'], battPower: ['power'] };
/**
 * Where the amounts come from: 'auto' is what Home Assistant's Energy settings
 * count, null leaves it out, an id is a sensor with an amount or a helper with
 * a price per kWh or m³, { amount } is such a price, typed. costs.span says
 * whether a sensor's amount is that of today, this month or this year.
 */
export const COST_SLOTS = ['power', 'feed', 'gas', 'water'];
/** Fixed costs as they are on a Dutch energy and water bill; credit is the energy tax reduction, which goes off the total. */
export const COST_FIXED = ['supply', 'grid', 'water', 'credit'];
export const COST_PERIODS = ['day', 'month', 'year'];
/** What the supplier charges for returned power (terugleverkosten): per kWh, or a fixed amount. */
export const FEE_PERIODS = ['kwh', ...COST_PERIODS];
/** Every cost a person can set, as the settings name it. Water has a price per m³ and a standing charge. */
export const COST_KEYS = [...COST_SLOTS, 'fee', ...COST_FIXED.map((slot) => `fixed.${slot}`)];
const COST_MAX = 100_000;

/** A typed amount: a comma or a point, no thousands separator. null when it is empty, undefined when it is no amount. */
export function parseAmount(value) {
  const text = String(value === undefined || value === null ? '' : value).replace(/[€\s]/g, '');
  if (!text) return null;
  const amount = /^\d{1,6}([.,]\d{0,5})?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
  return amount <= COST_MAX ? amount : undefined;
}

/** Radio stations and streams with a button on the music card. The address stays with people: a paired device gets the names (config-store.js). */
export const FAVS_MAX = 12;
const FAV_URL_MAX = 500;
/** An address a speaker can play: a web address, or one of Home Assistant's own media sources. The backend checks the same. */
export function isMediaAddress(text) {
  if (typeof text !== 'string' || text.length > FAV_URL_MAX || /[^!-~]/.test(text)) return false;
  if (/^media-source:\/\/[a-z0-9_]+\/./.test(text)) return true;
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch (err) {
    return false;
  }
}
function normalizeFavs(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap((fav) => {
    const name = cleanLabel(fav && fav.name);
    if (!name || !isId(fav.id) || seen.has(fav.id) || (fav.url !== undefined && !isMediaAddress(fav.url))) return [];
    seen.add(fav.id);
    return [{ id: fav.id, name, ...(fav.url === undefined ? {} : { url: fav.url }) }];
  }).slice(0, FAVS_MAX);
}

/** The doorbell: left out what follows by itself (doorbell.js); null is "none". */
function normalizeDoorbell(raw) {
  const pick = (key, domains) => {
    const v = raw && typeof raw === 'object' ? raw[key] : undefined;
    return v === null || (isId(v) && domains.includes(String(v).split('.')[0])) ? { [key]: v } : {};
  };
  const own = { ...pick('bell', ['event', 'binary_sensor']), ...pick('camera', ['camera']) };
  return Object.keys(own).length ? { doorbell: own } : {};
}

/** Playback details on the music card that can be switched off. */
export const MUSIC_SHOW = ['artwork', 'artist', 'room'];
export const MUSIC_FLAGS = ['multi', 'overview'];

// Shaped like Home Assistant ids: "area_id" or "domain.object_id".
const ID = /^[a-z0-9_]{1,60}(\.[a-z0-9_]{1,60})?$/;
const isId = (v) => typeof v === 'string' && ID.test(v);
const ids = (list) => (Array.isArray(list) ? [...new Set(list.filter(isId))] : []);

/** Trim, drop control characters and cap the length of a user-entered label. */
// The control-character range in the pattern is deliberate: removing them is the point.
export const cleanLabel = (value) => String(value === undefined || value === null || typeof value === 'object' ? '' : value)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX);

const CALENDAR_MAX = 10;

// `entity`: the sensor or helper with the amount; null is what a person typed.
const defaultCosts = () => ({
  map: Object.fromEntries(COST_SLOTS.map((slot) => [slot, 'auto'])),
  span: Object.fromEntries(COST_SLOTS.map((slot) => [slot, 'day'])),
  fixed: Object.fromEntries(COST_FIXED.map((slot) => [slot, { amount: null, per: ['credit', 'water'].includes(slot) ? 'year' : 'month', entity: null }])),
  fee: { amount: null, per: 'kwh', entity: null },
});

/** A place in a room's drawing: parts of its width and depth, each 0 to 1. */
const spot = (v) => {
  const at = Array.isArray(v) ? v.slice(0, 2) : [];
  return at.length === 2 && at.every((x) => typeof x === 'number' && x >= 0 && x <= 1) ? at.map((x) => Math.round(x * 100) / 100) : null;
};
const LAMPS_MAX = 60;
/** The lamps of a room with a place of their own on the floor plan: { entity id: [across, down] }, or nothing. */
function normalizeLamps(raw) {
  const all = Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([id, at]) => isId(id) && spot(at)).slice(0, LAMPS_MAX);
  return all.length ? { lamps: Object.fromEntries(all.map(([id, at]) => [id, spot(at)])) } : {};
}

export function defaultConfig(d) {
  const rooms = {};
  Object.keys(d.roomDefs).forEach((id) => {
    rooms[id] = { label: '', areas: [...d.roomDefs[id].areas], include: [...(d.roomDefs[id].include || [])], exclude: [], ...normalizeLamps(d.roomDefs[id].lamps) };
  });
  const cards = {};
  Object.keys(CARDS).forEach((view) => {
    cards[view] = CARDS[view].filter((id) => !OFF_BY_DEFAULT.includes(id));
  });
  return {
    version: CONFIG_VERSION,
    floors: Object.keys(d.floorDefs).map((id) => ({ id, label: '', rooms: [...d.floorDefs[id].rooms] })),
    rooms,
    cards,
    cardsSeen: [...NEW_CARDS],
    places: {},
    house: plot.defaultHouse(),
    ev: { map: Object.fromEntries(EV_SLOTS.map((slot) => [slot, null])), hide: [] },
    energy: { map: Object.fromEntries(ENERGY_SLOTS.map((slot) => [slot, 'auto'])) },
    costs: defaultCosts(),
    net: { unifi: true, zigbee: true },
    music: defaultMusic(d),
    // The demo's own scenes and helper are there; in a real house a person chooses them.
    entities: Object.fromEntries([...Object.keys(d.scenes || {}).filter((id) => typeof d.scenes[id].nameKey === 'string'), ...(d.demoHelpers || []).map((x) => x.id)].map((id) => [id, { commands: true }])),
    people: { hidden: [] },
    // The demo's own calendars (named by a translation key) are on; a real house starts with none chosen.
    calendar: { ids: (d.calendars || []).filter((cal) => cal.nameKey).map((cal) => cal.id).slice(0, CALENDAR_MAX), colors: {} },
  };
}

/** Colours a calendar can have on the Week card; the theme's own colours, readable in light and dark. */
export const CALENDAR_COLORS = ['teal', 'purple', 'amber', 'blue', 'orange', 'red'];
const CAL_ID = /^calendar\.[a-z0-9_]{1,80}$/;
/** A calendar's colour: the one chosen, else one by its place in the list. */
export function calendarColor(cfg, id) {
  const c = cfg.calendar || { ids: [], colors: {} };
  if (CALENDAR_COLORS.includes(c.colors[id])) return c.colors[id];
  const at = c.ids.indexOf(id);
  return CALENDAR_COLORS[(at < 0 ? 0 : at) % CALENDAR_COLORS.length];
}

function normalizeCalendar(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const ids = (Array.isArray(r.ids) ? [...new Set(r.ids)] : []).filter((id) => typeof id === 'string' && CAL_ID.test(id)).slice(0, CALENDAR_MAX);
  const colors = {};
  const rc = r.colors && typeof r.colors === 'object' ? r.colors : {};
  Object.keys(rc).forEach((id) => { if (CAL_ID.test(id) && CALENDAR_COLORS.includes(rc[id])) colors[id] = rc[id]; });
  return { ids, colors, ...(r.waste === null || (typeof r.waste === 'string' && CAL_ID.test(r.waste)) ? { waste: r.waste } : {}) };
}

const WASTE = /afval|waste|garbage|trash|rubbish|recycl/;
/** The calendar that says when waste is collected: chosen, none (null), or without a choice the first whose id says so; the server finds the same one. */
export function wasteCalendar(choice, list) {
  if (choice === null) return null;
  const hit = list.find((cal) => (choice && choice !== 'auto' ? cal.id === choice : WASTE.test(cal.id)));
  return hit ? hit.id : null;
}

const PEOPLE_MAX = 100;
/** True when the household chose not to show this person (settings, People). */
export const personHidden = (cfg, id) => Boolean(cfg.people && cfg.people.hidden.includes(id));

/**
 * Per-entity options, set in a room's settings but kept with the entity, so they hold in every room that shows it.
 * commands: a switch, scene or valve a person enabled for commands (step 10); the backend checks it on every command.
 */
export const ENTITY_OPTIONS = ['readOnly', 'ignoreOffline', 'commands', 'guest', 'quiet'];
const ENTITY_OPTIONS_MAX = 1000;

function normalizeEntities(raw) {
  const out = {};
  Object.keys(raw && typeof raw === 'object' ? raw : {}).slice(0, ENTITY_OPTIONS_MAX).forEach((id) => {
    const o = raw[id];
    if (!isId(id) || !o || typeof o !== 'object') return;
    const kept = Object.fromEntries(ENTITY_OPTIONS.filter((key) => o[key] === true).map((key) => [key, true]));
    if (Object.keys(kept).length) out[id] = kept;
  });
  return out;
}

/** True when the entity has that option switched on. */
export const entityOption = (cfg, entityId, key) => Boolean(cfg.entities && cfg.entities[entityId] && cfg.entities[entityId][key]);

/**
 * Every discovered player is managed at first. Home Assistant does not say
 * which speakers a permanent group contains, so the members are part of the
 * configuration; the demo fills them in.
 */
function defaultMusic(d) {
  // Live players say whether they are managed by default (speakers and groups); demo players all are.
  const all = Object.keys(d.speakers).filter((id) => d.speakers[id].suggested !== false);
  const members = {};
  all.filter((id) => d.speakers[id].kind === 'group').forEach((id) => {
    members[id] = [...(d.speakers[id].members || [])];
  });
  // Tabs by default; the list replaces them when it is switched on. Never both.
  return { multi: true, overview: false, players: all, names: {}, preferred: null, show: [...MUSIC_SHOW], members, favs: normalizeFavs(d.demoFavs) };
}

/** The parts of a floor that are no room; floors: those before it, an id is used once. */
function normalizeParts(raw, floors) {
  const seen = new Set(floors.flatMap((fl) => (fl.parts || []).map((part) => part.id)));
  return (Array.isArray(raw) ? raw : []).slice(0, PARTS_MAX).flatMap((part) => {
    const pos = part && gridPos(part.pos);
    if (!pos || !isId(part.id) || seen.has(part.id) || !PLAN_PARTS.includes(part.kind)) return [];
    seen.add(part.id);
    return [{ id: part.id, kind: part.kind, label: cleanLabel(part.label), pos }];
  });
}

/**
 * Turn anything (stored text, an imported file) into a valid configuration.
 * Unknown or malformed parts fall back to the defaults instead of throwing,
 * and every room ends up on exactly one floor.
 */
export function normalizeConfig(raw, d) {
  const base = defaultConfig(d);
  if (!raw || typeof raw !== 'object' || raw.version !== CONFIG_VERSION) return base;

  const rawRooms = raw.rooms && typeof raw.rooms === 'object' ? raw.rooms : {};
  const rooms = {};
  const floors = [];
  const placed = new Set();
  (Array.isArray(raw.floors) ? raw.floors : []).forEach((fl) => {
    if (!fl || !isId(fl.id) || floors.some((x) => x.id === fl.id)) return;
    const label = cleanLabel(fl.label);
    if (!label && !d.floorDefs[fl.id]) return; // a custom floor needs a name
    const own = ids(fl.rooms).filter((id) => !placed.has(id) && rawRooms[id] && typeof rawRooms[id] === 'object');
    own.forEach((id) => placed.add(id));
    const parts = normalizeParts(fl.parts, floors);
    floors.push({ id: fl.id, label, rooms: own, ...(parts.length ? { parts } : {}) });
  });
  if (!floors.length) return base;

  floors.forEach((fl) => {
    fl.rooms = fl.rooms.filter((id) => {
      const r = rawRooms[id];
      const label = cleanLabel(r.label);
      if (!label && !d.roomDefs[id]) return false; // a custom room needs a name
      const pos = gridPos(r.pos);
      rooms[id] = { label, areas: ids(r.areas), include: ids(r.include), exclude: ids(r.exclude), ...(ROOM_LOOKS.includes(r.look) ? { look: r.look } : {}), ...(pos ? { pos } : {}), ...normalizeLamps(r.lamps) };
      return true;
    });
  });

  const cards = {};
  Object.keys(CARDS).forEach((view) => {
    const list = raw.cards && Array.isArray(raw.cards[view]) ? raw.cards[view] : base.cards[view];
    cards[view] = [...new Set(list.filter((id) => CARDS[view].includes(id)))];
  });

  const rawPlaces = raw.places && typeof raw.places === 'object' ? raw.places : {};
  const places = Object.fromEntries(CARDS.home.filter((id) => HOME_PLACES.includes(rawPlaces[id]) && rawPlaces[id] !== defaultPlace(id)).map((id) => [id, rawPlaces[id]]));

  const rawEv = raw.ev && typeof raw.ev === 'object' ? raw.ev : {};
  const rawMap = rawEv.map && typeof rawEv.map === 'object' ? rawEv.map : {};
  const ev = {
    map: Object.fromEntries(EV_SLOTS.map((slot) => [slot, isId(rawMap[slot]) ? rawMap[slot] : null])),
    hide: (Array.isArray(rawEv.hide) ? rawEv.hide : []).filter((slot) => EV_SLOTS.includes(slot)),
  };
  const rawEnergy = raw.energy && raw.energy.map && typeof raw.energy.map === 'object' ? raw.energy.map : {};
  const energySlot = (v) => (v === null || isId(v) ? v : 'auto');
  const costs = defaultCosts();
  const rawCosts = raw.costs && typeof raw.costs === 'object' ? raw.costs : {};
  const amountOf = (f) => (Number.isFinite(f.amount) && f.amount >= 0 && f.amount <= COST_MAX ? f.amount : null);
  COST_SLOTS.forEach((slot) => {
    const v = rawCosts.map && rawCosts.map[slot];
    costs.map[slot] = v && typeof v === 'object' ? { amount: amountOf(v) } : energySlot(v);
    const span = rawCosts.span && rawCosts.span[slot]; // not saved before v0.34: then a sensor counts today
    if (COST_PERIODS.includes(span)) costs.span[slot] = span;
  });
  const typed = (to, from, periods) => {
    const f = from || {};
    to.amount = amountOf(f);
    if (periods.includes(f.per)) to.per = f.per;
    if (isId(f.entity)) to.entity = f.entity;
  };
  COST_FIXED.forEach((slot) => typed(costs.fixed[slot], rawCosts.fixed && rawCosts.fixed[slot], COST_PERIODS));
  typed(costs.fee, rawCosts.fee, FEE_PERIODS);
  // A configuration saved before the costs existed gets their card once, after the daily balance.
  if (!raw.costs && !cards.energy.includes('costs')) cards.energy.splice(cards.energy.indexOf('balance') + 1 || cards.energy.length, 0, 'costs');
  const energy = { map: Object.fromEntries(ENERGY_SLOTS.map((slot) => [slot, energySlot(rawEnergy[slot])])) };
  const rawNet = raw.net && typeof raw.net === 'object' ? raw.net : {};
  const net = { unifi: rawNet.unifi !== false, zigbee: rawNet.zigbee !== false };

  // A configuration saved before the music settings existed keeps the defaults.
  let music = base.music;
  if (raw.music && typeof raw.music === 'object') {
    const m = raw.music;
    const players = ids(m.players);
    const names = {};
    Object.keys(m.names && typeof m.names === 'object' ? m.names : {}).forEach((id) => {
      const label = cleanLabel(m.names[id]);
      if (isId(id) && label) names[id] = label;
    });
    const members = {};
    Object.keys(m.members && typeof m.members === 'object' ? m.members : {}).forEach((id) => {
      if (isId(id)) members[id] = ids(m.members[id]).filter((x) => x !== id);
    });
    music = {
      multi: m.multi !== false,
      overview: m.overview === true,
      players,
      names,
      preferred: players.includes(m.preferred) ? m.preferred : null,
      show: Array.isArray(m.show) ? MUSIC_SHOW.filter((key) => m.show.includes(key)) : base.music.show,
      members,
      favs: normalizeFavs(m.favs),
    };
  }

  const people = { hidden: ids(raw.people && raw.people.hidden).slice(0, PEOPLE_MAX) };
  // A configuration saved before calendars existed gets the Week card once; live, until a calendar is chosen it asks for one (hidden while Home Assistant has none).
  if (!raw.calendar && !cards.home.includes('week')) cards.home.unshift('week');
  const seen = Array.isArray(raw.cardsSeen) ? raw.cardsSeen : [];
  Object.keys(CARDS).forEach((view) => CARDS[view].forEach((id, i) => {
    if (!NEW_CARDS.includes(id) || seen.includes(id) || cards[view].includes(id)) return;
    const after = CARDS[view].slice(i + 1).find((other) => cards[view].includes(other));
    cards[view].splice(after ? cards[view].indexOf(after) : cards[view].length, 0, id);
  }));
  const calendar = raw.calendar ? normalizeCalendar(raw.calendar) : defaultConfig(d).calendar;
  // Left out: the machines found by their id (machines.js), and the parcels shown.
  const more = { ...(Array.isArray(raw.machines) ? { machines: ids(raw.machines).slice(0, MACHINES_MAX) } : {}), ...(raw.parcels === false ? { parcels: false } : {}), ...normalizeDoorbell(raw.doorbell) };
  return { version: CONFIG_VERSION, floors, rooms, cards, cardsSeen: [...NEW_CARDS], places, house: plot.normalizeHouse(raw.house, cleanLabel, (id) => Object.keys(rooms).includes(id)), ev, energy, costs, net, music, entities: normalizeEntities(raw.entities), people, calendar, ...more };
}

/** Parse exported or stored text. Returns null when it is not a configuration at all. */
export function parseConfig(text, d) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return null;
  }
  if (!raw || typeof raw !== 'object' || raw.version !== CONFIG_VERSION || !Array.isArray(raw.floors)) return null;
  return normalizeConfig(raw, d);
}

export const serializeConfig = (cfg) => JSON.stringify(cfg, null, 2);

// ---------- Queries ----------

/**
 * The room an area is in, as { id, whole }: whole when the room is nothing but that area, apart from areas that are
 * gone in Home Assistant. Such a room comes first, and of those the area's own. null: in no room.
 */
export function roomOfArea(cfg, d, areaId) {
  const known = Object.keys(d.ha.areas);
  const found = Object.keys(cfg.rooms).filter((id) => cfg.rooms[id].areas.includes(areaId))
    .map((id) => ({ id, whole: cfg.rooms[id].areas.every((other) => other === areaId || !known.includes(other)) }));
  return found.sort((a, b) => Number(b.whole) - Number(a.whole) || Number(b.id === areaId) - Number(a.id === areaId))[0] || null;
}
export const floorOf = (cfg, roomId) => cfg.floors.find((fl) => fl.rooms.includes(roomId)) || null;
export const hiddenCards = (cfg, view) => CARDS[view].filter((id) => !cfg.cards[view].includes(id));
export const netSources = (cfg) => NET_SOURCES.filter((src) => cfg.net[src]);
/** All shows whatever is configured; a source's own view exists only when it is configured. */
export const netViews = (cfg) => (netSources(cfg).length ? ['all', ...netSources(cfg)] : []);

function nextId(prefix, taken) {
  let n = 1;
  while (taken.includes(`${prefix}_${String(n).padStart(2, '0')}`)) n += 1;
  return `${prefix}_${String(n).padStart(2, '0')}`;
}

function shift(list, item, dir) {
  const from = list.indexOf(item);
  const to = from + (dir === 'up' ? -1 : 1);
  if (from < 0 || to < 0 || to >= list.length) return false;
  list.splice(to, 0, list.splice(from, 1)[0]);
  return true;
}

/** Home cards that start beside the floor plan on a wide screen, and those that start under it in the same column; the others start with the full width. */
export const HOME_SIDE = ['lights', 'music'];
export const HOME_UNDER = ['weather', 'tonight'];
/** Where a home card is on a wide screen: beside the plan, above or under it, or below everything. The household chooses. */
export const HOME_PLACES = ['left', 'right', 'top', 'under', 'below'];
const defaultPlace = (id) => (HOME_SIDE.includes(id) ? 'right' : HOME_UNDER.includes(id) ? 'under' : 'below');
/** Without a chosen place these join a column that is there, so the plan never changes its width for them. Without one: here. */
const JOINS = { attention: 'top', machines: 'under' };
export function homePlace(cfg, id) {
  const chosen = (x) => cfg.places && cfg.places[x];
  if (chosen(id)) return chosen(id);
  if (!(id in JOINS)) return defaultPlace(id);
  const on = (side) => cfg.cards.home.some((x) => (chosen(x) || (x in JOINS ? null : defaultPlace(x))) === side);
  return ['right', 'left'].find(on) || JOINS[id];
}
/** Whether the screen is wide enough for them there: a landscape tablet or a computer. */
export const planBeside = (layout) => layout === 'landscape' || layout === 'desktop';

/** Swap a card with its neighbour in the same column, so every move is one you see. */
function shiftBeside(cfg, list, item, dir) {
  const peers = list.filter((id) => homePlace(cfg, id) === homePlace(cfg, item));
  const other = peers[peers.indexOf(item) + (dir === 'up' ? -1 : 1)];
  if (!list.includes(item) || !other) return false;
  const from = list.indexOf(item);
  list[list.indexOf(other)] = item;
  list[from] = other;
  return true;
}

/** Every room and part of a floor with its place: the household's own, or the generated one on the grid. */
export const planItems = (cfg, d, fl) => fl.rooms.map((id) => ({ id, kind: 'room', look: cfg.rooms[id].look, pos: cfg.rooms[id].pos ? [...cfg.rooms[id].pos] : onGrid(d.rooms[id].geom) }))
  .concat((fl.parts || []).map(({ id, kind, pos }) => ({ id, kind, pos: [...pos] })));
/** Whether the household arranged this floor itself. */
export const ownPlan = (cfg, fl) => Boolean(fl.parts) || fl.rooms.some((id) => cfg.rooms[id].pos);

function keepPlaces(cfg, fl, items) {
  items.forEach(({ id, pos }) => {
    const part = (fl.parts || []).find((p) => p.id === id);
    if (part) part.pos = pos;
    else if (fl.rooms.includes(id)) cfg.rooms[id].pos = pos;
  });
}

/** Give one item of a floor the place that find() returns, when it is free. The whole floor is then arranged by hand. */
function arrange(cfg, d, id, find) {
  const fl = cfg.floors.find((x) => x.rooms.includes(id) || (x.parts || []).some((p) => p.id === id));
  if (!fl) return false;
  const items = planItems(cfg, d, fl);
  const item = items.find((i) => i.id === id);
  const pos = find(items, item);
  if (!pos || pos.join() === item.pos.join() || !isFree(items, item, pos)) return false;
  item.pos = pos;
  if (!settle(items)) return false;
  keepPlaces(cfg, fl, items);
  return true;
}

function toggleIn(list, item) {
  const at = list.indexOf(item);
  if (at < 0) list.push(item);
  else list.splice(at, 1);
}

// ---------- Changes. Each mutates cfg and returns whether anything changed. ----------

/** Where a cost is kept (a key of COST_KEYS). For electricity, gas, water and feed-in: only while its price is typed. */
export function costAt(cfg, key) {
  if (!COST_KEYS.includes(key)) return null;
  if (key === 'fee') return cfg.costs.fee;
  if (key.startsWith('fixed.')) return cfg.costs.fixed[key.slice(6)];
  return cfg.costs.map[key] && typeof cfg.costs.map[key] === 'object' ? cfg.costs.map[key] : null;
}

/** Which span the sensor of electricity, gas, water or feed-in counts: day, month or year. */
export const costSpan = (cfg, slot) => (cfg.costs.span || {})[slot] || 'day';

export const edit = {
  addFloor(cfg, label) {
    const clean = cleanLabel(label);
    if (!clean) return null;
    const id = nextId('floor', cfg.floors.map((fl) => fl.id));
    cfg.floors.push({ id, label: clean, rooms: [] });
    return id;
  },
  /** An empty label is allowed only for a default floor, which then shows its built-in name. */
  renameFloor(cfg, d, id, label) {
    const fl = cfg.floors.find((x) => x.id === id);
    const clean = cleanLabel(label);
    if (!fl || (!clean && !d.floorDefs[id])) return false;
    fl.label = clean;
    return true;
  },
  moveFloor: (cfg, id, dir) => shift(cfg.floors, cfg.floors.find((fl) => fl.id === id), dir),
  /** Only an empty floor can go, and one floor always remains. Rooms are never deleted with it. */
  removeFloor(cfg, id) {
    const fl = cfg.floors.find((x) => x.id === id);
    if (!fl || fl.rooms.length || cfg.floors.length < 2) return false;
    cfg.floors.splice(cfg.floors.indexOf(fl), 1);
    return true;
  },
  addRoom(cfg, floorId, label) {
    const fl = cfg.floors.find((x) => x.id === floorId);
    const clean = cleanLabel(label);
    if (!fl || !clean) return null;
    const id = nextId('room', Object.keys(cfg.rooms));
    cfg.rooms[id] = { label: clean, areas: [], include: [], exclude: [] };
    fl.rooms.push(id);
    return id;
  },
  renameRoom(cfg, d, id, label) {
    const clean = cleanLabel(label);
    if (!cfg.rooms[id] || (!clean && !d.roomDefs[id])) return false;
    cfg.rooms[id].label = clean;
    return true;
  },
  moveRoom(cfg, id, dir) {
    const fl = floorOf(cfg, id);
    return Boolean(fl) && shift(fl.rooms, id, dir);
  },
  setRoomFloor(cfg, id, floorId) {
    const from = floorOf(cfg, id);
    const to = cfg.floors.find((fl) => fl.id === floorId);
    if (!from || !to || from === to) return false;
    from.rooms.splice(from.rooms.indexOf(id), 1);
    to.rooms.push(id);
    delete cfg.rooms[id].pos; // its place was on the other floor
    return true;
  },
  removeRoom(cfg, id) {
    const fl = floorOf(cfg, id);
    if (!fl) return false;
    fl.rooms.splice(fl.rooms.indexOf(id), 1);
    delete cfg.rooms[id];
    cfg.house.items.forEach((item) => { if (item.room === id) delete item.room; });
    return true;
  },
  linkArea(cfg, roomId, areaId) {
    const room = cfg.rooms[roomId];
    if (!room || !isId(areaId) || room.areas.includes(areaId)) return false;
    room.areas.push(areaId);
    return true;
  },
  unlinkArea(cfg, roomId, areaId) {
    const room = cfg.rooms[roomId];
    if (!room || !room.areas.includes(areaId)) return false;
    room.areas.splice(room.areas.indexOf(areaId), 1);
    return true;
  },
  includeEntity(cfg, roomId, entityId) {
    const room = cfg.rooms[roomId];
    if (!room || !isId(entityId) || room.include.includes(entityId)) return false;
    room.include.push(entityId);
    return true;
  },
  dropEntity(cfg, roomId, entityId) {
    const room = cfg.rooms[roomId];
    if (!room || !room.include.includes(entityId)) return false;
    room.include.splice(room.include.indexOf(entityId), 1);
    return true;
  },
  /** Show a calendar on the Week card, or stop showing it. */
  toggleCalendar(cfg, id) {
    if (!CAL_ID.test(String(id))) return false;
    if (!cfg.calendar) cfg.calendar = { ids: [], colors: {} };
    const list = cfg.calendar.ids;
    if (list.includes(id)) list.splice(list.indexOf(id), 1);
    else if (list.length < CALENDAR_MAX) {
      if (!CALENDAR_COLORS.includes(cfg.calendar.colors[id])) cfg.calendar.colors[id] = CALENDAR_COLORS.find((col) => !list.some((x) => calendarColor(cfg, x) === col)) || CALENDAR_COLORS[0];
      list.push(id);
    } else return false;
    return true;
  },
  setCalendarColor(cfg, id, color) {
    if (!CAL_ID.test(String(id)) || !CALENDAR_COLORS.includes(color)) return false;
    if (!cfg.calendar) cfg.calendar = { ids: [], colors: {} };
    cfg.calendar.colors[id] = color;
    return true;
  },
  /** Show or hide a person on the home screen. */
  togglePerson(cfg, id) {
    if (!isId(id)) return false;
    if (!cfg.people) cfg.people = { hidden: [] };
    if (!cfg.people.hidden.includes(id) && cfg.people.hidden.length >= PEOPLE_MAX) return false;
    toggleIn(cfg.people.hidden, id);
    return true;
  },
  /** Which calendar says when waste is collected: its id, null for none, or 'auto'. */
  setWaste(cfg, id) {
    if (id !== null && id !== 'auto' && !CAL_ID.test(String(id))) return false;
    if (!cfg.calendar) cfg.calendar = { ids: [], colors: {} };
    if (id === 'auto') delete cfg.calendar.waste;
    else cfg.calendar.waste = id;
    return true;
  },
  /** The household's own list of machines; `list` is what shows now, which the first change starts from. */
  addMachine(cfg, list, id) {
    if (!isId(id) || list.includes(id) || list.length >= MACHINES_MAX) return false;
    cfg.machines = [...list, id];
    return true;
  },
  removeMachine(cfg, list, id) {
    if (!list.includes(id)) return false;
    cfg.machines = list.filter((x) => x !== id);
    return true;
  },
  /** Back to the machines found by themselves. */
  /** Returns what is wrong ('name', 'url', 'full') or null when it was added. */
  addFavourite(cfg, name, url) {
    const label = cleanLabel(name);
    const address = String(url || '').trim();
    if (!label) return 'name';
    if (!isMediaAddress(address)) return 'url';
    if (cfg.music.favs.length >= FAVS_MAX) return 'full';
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'fav';
    let id = base;
    for (let n = 2; cfg.music.favs.some((fav) => fav.id === id); n += 1) id = `${base}_${n}`;
    cfg.music.favs.push({ id, name: label, url: address });
    return null;
  },
  removeFavourite(cfg, id) {
    const at = cfg.music.favs.findIndex((fav) => fav.id === id);
    if (at < 0) return false;
    cfg.music.favs.splice(at, 1);
    return true;
  },
  /** choices: what bellChoices() offers. The camera of the same device comes along. */
  setBell(cfg, value, choices) {
    const own = { ...(cfg.doorbell || {}) };
    if (value === 'auto') { delete own.bell; delete own.camera; }
    else if (value === '') own.bell = null;
    else {
      const choice = choices.find((x) => x.id === value);
      if (!choice) return false;
      own.bell = value;
      if (choice.camera) own.camera = choice.camera;
    }
    cfg.doorbell = own;
    if (!Object.keys(own).length) delete cfg.doorbell;
    return true;
  },
  setBellCamera(cfg, value) {
    if (value !== 'auto' && value !== '' && !(isId(value) && value.startsWith('camera.'))) return false;
    const own = { ...(cfg.doorbell || {}) };
    if (value === 'auto') delete own.camera;
    else own.camera = value || null;
    cfg.doorbell = own;
    if (!Object.keys(own).length) delete cfg.doorbell;
    return true;
  },
  autoMachines(cfg) {
    if (!cfg.machines) return false;
    delete cfg.machines;
    return true;
  },
  toggleParcels(cfg) {
    if (cfg.parcels === false) delete cfg.parcels;
    else cfg.parcels = false;
    return true;
  },
  /** Switch a per-entity option (ENTITY_OPTIONS) on or off. */
  setEntityOption(cfg, entityId, key, on) {
    if (!isId(entityId) || !ENTITY_OPTIONS.includes(key)) return false;
    if (!cfg.entities) cfg.entities = {};
    const own = { ...(cfg.entities[entityId] || {}) };
    if (on) own[key] = true;
    else delete own[key];
    if (Object.keys(own).length) cfg.entities[entityId] = own;
    else delete cfg.entities[entityId];
    return true;
  },
  toggleEntity(cfg, roomId, entityId) {
    if (!cfg.rooms[roomId] || !isId(entityId)) return false;
    toggleIn(cfg.rooms[roomId].exclude, entityId);
    return true;
  },
  /** Put a room or a part somewhere else, or give it another size. False when something is in the way. */
  placeItem(cfg, d, id, pos) {
    return arrange(cfg, d, id, () => gridPos(pos));
  },
  /** One step left, right, up or down (past what is in the way), or wider, narrower, deeper, shallower. */
  stepItem(cfg, d, id, step) {
    return arrange(cfg, d, id, (items, item) => nudged(items, item, step) || resized(items, item, step));
  },
  addPart(cfg, d, floorId, kind) {
    const fl = cfg.floors.find((x) => x.id === floorId);
    if (!fl || !PLAN_PARTS.includes(kind) || (fl.parts || []).length >= PARTS_MAX) return null;
    const items = planItems(cfg, d, fl);
    const part = { id: nextId('part', cfg.floors.flatMap((x) => (x.parts || []).map((p) => p.id))), kind, label: '' };
    part.pos = freeSpot(items, part, PART_SIZES[kind]);
    if (!settle([...items, part])) return null;
    keepPlaces(cfg, fl, items);
    fl.parts = [...(fl.parts || []), part];
    return part.id;
  },
  /** A part without a name of its own shows none: a terrace looks like one. */
  renamePart(cfg, id, label) {
    const part = cfg.floors.flatMap((fl) => fl.parts || []).find((p) => p.id === id);
    if (!part) return false;
    part.label = cleanLabel(label);
    return true;
  },
  removePart(cfg, id) {
    const fl = cfg.floors.find((x) => (x.parts || []).some((p) => p.id === id));
    if (!fl) return false;
    fl.parts = fl.parts.filter((p) => p.id !== id);
    if (!fl.parts.length) delete fl.parts;
    return true;
  },
  /** Hangs a lamp on its own place in the room's drawing (spot above), nearest to it inside the room; without one it is taken away. */
  placeLamp(cfg, roomId, lampId, at) {
    const room = cfg.rooms[roomId];
    const old = room && room.lamps ? room.lamps[lampId] : null;
    if (!room || (!at && !old)) return false;
    if (!at) {
      delete room.lamps[lampId];
      if (!Object.keys(room.lamps).length) delete room.lamps;
      return true;
    }
    const to = isId(lampId) ? spot(at.map((v) => Math.max(0, Math.min(1, v)))) : null;
    if (!to || (old && old.join() === to.join())) return false;
    room.lamps = { ...room.lamps, [lampId]: to };
    return true;
  },
  /** How a room is drawn, and with that whether it is outside. '' is by its name. */
  setLook(cfg, id, look) {
    const room = cfg.rooms[id];
    if (!room || (look && !ROOM_LOOKS.includes(look)) || (room.look || '') === (look || '')) return false;
    if (look) room.look = look;
    else delete room.look;
    return true;
  },
  /**
   * A part becomes the room of a Home Assistant area: in the same place, looking as it did. The area's room is moved
   * here; an area that is part of a larger room is taken out of it. So its lamps are never in two places.
   * name: the area's, for a new room. Returns { id, from, taken }: the room, the floor it came from (null when new)
   * and the larger room that lost the area (null when none).
   */
  linkPart(cfg, d, partId, areaId, name) {
    const fl = cfg.floors.find((x) => (x.parts || []).some((p) => p.id === partId));
    const part = fl && fl.parts.find((p) => p.id === partId);
    if (!part || !ROOM_LOOKS.includes(part.kind) || !Object.keys(d.ha.areas).includes(areaId)) return null;
    const items = planItems(cfg, d, fl);
    const now = roomOfArea(cfg, d, areaId);
    let id = now && now.whole ? now.id : null;
    const from = id && floorOf(cfg, id);
    if (!id) {
      if (now) cfg.rooms[now.id].areas = cfg.rooms[now.id].areas.filter((other) => other !== areaId);
      id = d.roomDefs[areaId] && !cfg.rooms[areaId] ? areaId : nextId('room', Object.keys(cfg.rooms));
      cfg.rooms[id] = { label: d.roomDefs[id] ? '' : cleanLabel(name) || areaId, areas: [areaId], include: [], exclude: [] };
    } else from.rooms.splice(from.rooms.indexOf(id), 1);
    const room = cfg.rooms[id];
    if (part.label) room.label = part.label; // what the household called this place
    room.look = part.kind;
    edit.removePart(cfg, partId);
    fl.rooms.push(id);
    const placed = items.filter((item) => item.id !== id && item.id !== partId).concat({ id, kind: 'room', pos: [...part.pos] });
    settle(placed);
    keepPlaces(cfg, fl, placed);
    return { id, from: from ? from.id : null, taken: now && !now.whole ? now.id : null };
  },
  /** Back to the generated layout. The parts stay, moved only where a room now is. */
  autoPlan(cfg, d, floorId) {
    const fl = cfg.floors.find((x) => x.id === floorId);
    if (!fl) return false;
    const rooms = fl.rooms.map((id) => ({ id, kind: 'room', size: (d.rooms[id] && d.rooms[id].size) || [3, 3] }));
    layoutFloor(rooms);
    fl.rooms.forEach((id) => { delete cfg.rooms[id].pos; });
    if (!fl.parts) return true;
    const items = rooms.map(({ id, kind, geom }) => ({ id, kind, pos: onGrid(geom) }));
    fl.parts.forEach((part) => {
      if (!isFree(items, part, part.pos)) part.pos = freeSpot(items, part, [part.pos[2], part.pos[3]]);
      items.push(part);
    });
    settle(items);
    keepPlaces(cfg, fl, items);
    return true;
  },
  /** beside: the home cards are in groups (homePlace), a card moves within its own. */
  moveCard: (cfg, view, id, dir, beside = false) => Boolean(cfg.cards[view]) && (beside ? shiftBeside(cfg, cfg.cards[view], id, dir) : shift(cfg.cards[view], id, dir)),
  /** Drop a card before another one (or last), on the home screen also in another place. */
  placeCard(cfg, view, id, place, before = null) {
    const list = cfg.cards[view];
    if (!list || !list.includes(id) || before === id || (view === 'home' ? !HOME_PLACES.includes(place) : Boolean(place))) return false;
    const was = JSON.stringify([list, cfg.places]);
    list.splice(list.indexOf(id), 1);
    list.splice(list.includes(before) ? list.indexOf(before) : list.length, 0, id);
    if (view === 'home') {
      cfg.places = { ...cfg.places, [id]: place };
      if (place === defaultPlace(id)) delete cfg.places[id];
    }
    return JSON.stringify([list, cfg.places]) !== was;
  },
  /** One choice about the house on the Energy screen. */
  setHouse: (cfg, key, value) => plot.setHouse(cfg.house, key, value),
  addHouseItem: (cfg, kind) => (plot.PLOT_KINDS.includes(kind) && cfg.house.items.length < plot.PLOT_MAX ? plot.addItem(cfg.house, kind) : null),
  placeHouseItem: (cfg, id, pos) => plot.placeItem(cfg.house, id, pos),
  stepHouseItem: (cfg, id, step) => plot.stepItem(cfg.house, id, step),
  removeHouseItem: (cfg, id) => plot.removeItem(cfg.house, id),
  renameHouseItem(cfg, id, label) {
    const item = cfg.house.items.find((i) => i.id === id);
    if (item) item.label = cleanLabel(label);
    return Boolean(item);
  },
  /** What this thing on the plot is: a room, opened from there. '' for none. */
  linkHouseItem: (cfg, id, roomId) => (!roomId || Object.keys(cfg.rooms).includes(roomId)) && plot.linkRoom(cfg.house, id, roomId),
  autoHouse(cfg) {
    cfg.house = plot.autoHouse(cfg.house);
    return true;
  },
  hideCard(cfg, view, id) {
    const list = cfg.cards[view];
    if (!list || !list.includes(id)) return false;
    list.splice(list.indexOf(id), 1);
    return true;
  },
  showCard(cfg, view, id) {
    if (!CARDS[view] || !CARDS[view].includes(id) || cfg.cards[view].includes(id)) return false;
    cfg.cards[view].push(id);
    return true;
  },
  resetCards(cfg, d) {
    cfg.cards = defaultConfig(d).cards;
    cfg.places = {};
    return true;
  },
  /** 'auto', '' (nothing) or an entity id. */
  setEnergyEntity(cfg, slot, value) {
    if (!ENERGY_SLOTS.includes(slot)) return false;
    cfg.energy.map[slot] = value === 'auto' ? 'auto' : (isId(value) ? value : null);
    return true;
  },
  /** 'typed', a sensor or helper, and for what was used also 'auto' or '' (left out). `per`: the period the helper's name mentions. */
  setCostSource(cfg, key, value, per = null) {
    if (!COST_KEYS.includes(key)) return false;
    if (COST_SLOTS.includes(key)) {
      if (value === 'typed') cfg.costs.map[key] = costAt(cfg, key) || { amount: null };
      else cfg.costs.map[key] = value === 'auto' ? 'auto' : (isId(value) ? value : null);
      cfg.costs.span[key] = COST_PERIODS.includes(per) ? per : 'day';
      return true;
    }
    const to = costAt(cfg, key);
    to.entity = value !== 'typed' && isId(value) ? value : null;
    if (to.entity && COST_PERIODS.includes(per)) to.per = per;
    return true;
  },
  /** `value` as typed; false when it is not an amount. */
  setCostAmount(cfg, key, value) {
    const amount = parseAmount(value);
    const to = costAt(cfg, key);
    if (!to || amount === undefined) return false;
    to.amount = amount;
    return true;
  },
  setCostPeriod(cfg, key, per) {
    if (COST_SLOTS.includes(key)) {
      if (!COST_PERIODS.includes(per)) return false;
      cfg.costs.span[key] = per;
      return true;
    }
    const to = costAt(cfg, key);
    if (!to || !(key === 'fee' ? FEE_PERIODS : COST_PERIODS).includes(per)) return false;
    to.per = per;
    return true;
  },
  setEvEntity(cfg, slot, entityId) {
    if (!EV_SLOTS.includes(slot)) return false;
    cfg.ev.map[slot] = isId(entityId) ? entityId : null;
    return true;
  },
  toggleEvStat(cfg, slot) {
    if (!EV_SLOTS.includes(slot)) return false;
    toggleIn(cfg.ev.hide, slot);
    return true;
  },
  toggleNetSource(cfg, src) {
    if (!NET_SOURCES.includes(src)) return false;
    cfg.net[src] = !cfg.net[src];
    return true;
  },
  toggleMusicFlag(cfg, flag) {
    if (!MUSIC_FLAGS.includes(flag)) return false;
    cfg.music[flag] = !cfg.music[flag];
    return true;
  },
  toggleMusicShow(cfg, key) {
    if (!MUSIC_SHOW.includes(key)) return false;
    toggleIn(cfg.music.show, key);
    return true;
  },
  /** Manage a player or stop managing it. Its name and group members are kept for when it comes back. */
  togglePlayer(cfg, id) {
    if (!isId(id)) return false;
    toggleIn(cfg.music.players, id);
    if (!cfg.music.players.includes(cfg.music.preferred)) cfg.music.preferred = null;
    return true;
  },
  /** An empty name goes back to the name Home Assistant gives the player. */
  renamePlayer(cfg, id, label) {
    if (!isId(id)) return false;
    const clean = cleanLabel(label);
    if (clean) cfg.music.names[id] = clean;
    else delete cfg.music.names[id];
    return true;
  },
  setPreferredPlayer(cfg, id) {
    if (id && !cfg.music.players.includes(id)) return false;
    cfg.music.preferred = id || null;
    return true;
  },
  toggleGroupMember(cfg, groupId, memberId) {
    if (!isId(groupId) || !isId(memberId) || groupId === memberId) return false;
    if (!cfg.music.members[groupId]) cfg.music.members[groupId] = [];
    toggleIn(cfg.music.members[groupId], memberId);
    return true;
  },
};
