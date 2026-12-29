// The energy screen from Home Assistant (step 7, read-only): power now from the
// live states, today's totals from the backend's /api/ha/energy, both in the
// shape the demo uses. A value without a source is null, and the views leave
// it out; nothing is made up and unavailable is never shown as 0.
import { COST_SLOTS } from './config.js';
import { currencyOf, isMoney } from './costs.js';
import { numeric } from './live.js';

const OFF = ['unavailable', 'unknown'];
const POWER = { W: 1, kW: 1000, MW: 1e6 };
const VOLUME = ['m³', 'ft³', 'L', 'CCF', 'MCF', 'gal'];
const POWER_CLASSES = ['power', 'battery'];

const sum = (list) => (list.length && list.every((v) => v !== null) ? list.reduce((a, b) => a + b, 0) : null);
const sum0 = (list) => (list.length ? sum(list) : 0);
const clampPct = (v) => (v === null || !Number.isFinite(v) ? null : Math.max(0, Math.min(100, v)));

/** A sensor's value in W (power) or % (battery), or null when it is not a usable number. */
export function reading(states, id) {
  const st = id && states[id];
  if (!st || OFF.includes(st.s)) return null;
  const v = numeric(st.s);
  if (v === undefined) return null;
  const unit = st.a && st.a.unit_of_measurement;
  if (unit === '%') return v;
  return unit in POWER ? v * POWER[unit] : null;
}

/** Power as the Energy settings describe it: one sensor, an inverted one, or an in/out pair. */
function settingsPower(states, p) {
  if (!p) return null;
  if (p.rate) {
    const v = reading(states, p.rate);
    return v === null ? null : (p.inverted ? -v : v);
  }
  const from = reading(states, p.from);
  const to = reading(states, p.to);
  return from === null || to === null ? null : from - to;
}

/** The value for one slot: the user's sensor, nothing, or (auto) the Energy settings' sensor. */
function slot(states, choice, auto) {
  if (choice === null) return null;
  if (choice && choice !== 'auto') return reading(states, choice);
  return auto();
}

/** The device each entity belongs to, by name (entity id -> device name). */
export function deviceNames(registry) {
  const { entities = [], deviceNames: byDevice = {} } = registry || {};
  return Object.fromEntries(entities.filter((e) => e.device && byDevice[e.device]).map((e) => [e.id, String(byDevice[e.device])]));
}

/** Sensors the pickers offer, from the live states: power and battery sensors with a known unit. */
export function energySensors(states, names = {}) {
  const out = {};
  for (const [id, st] of Object.entries(states)) {
    const a = (st && st.a) || {};
    if (!id.startsWith('sensor.') || !POWER_CLASSES.includes(a.device_class)) continue;
    out[id] = { name: names[id] || a.friendly_name || id, cls: a.device_class, unit: typeof a.unit_of_measurement === 'string' ? a.unit_of_measurement : '' };
  }
  return out;
}

/** Sensors with an amount of money, for the costs' pickers. `skip`: Home Assistant's own cost sensors, which count on and on. */
export function moneySensors(states, names = {}, skip = []) {
  return Object.fromEntries(Object.entries(states)
    .filter(([id, st]) => id.startsWith('sensor.') && !skip.includes(id) && isMoney(st && st.a))
    .map(([id, st]) => [id, { name: names[id] || st.a.friendly_name || id }]));
}

/**
 * d.costs: per slot { value, currency }, or nothing when it has no source. `ids`
 * are the backend's cost statistics, `today` their change today. What was fed
 * back is a credit: negative, also when the chosen sensor counts it as positive.
 */
function buildCosts(ids = {}, today, states, map) {
  const currency = (id) => currencyOf(states[id] && states[id].a && states[id].a.unit_of_measurement);
  const out = {};
  for (const slot of COST_SLOTS) {
    const choice = map[slot];
    if (choice === 'auto') {
      const list = ids[slot] || [];
      if (!list.length) continue;
      const value = sum(list.map(today));
      out[slot] = { value: value !== null && slot === 'feed' ? 0 - value : value, currency: list.map(currency).find(Boolean) || '' };
    } else if (choice) {
      const st = states[choice];
      const v = st && !OFF.includes(st.s) ? numeric(st.s) : undefined;
      out[slot] = { value: v === undefined ? null : (slot === 'feed' ? 0 - Math.abs(v) : v), currency: currency(choice) };
    }
  }
  return out;
}

/** Forecast for today in kWh: all of today, and the part until now. `now` is a Date in the browser's time zone. */
function forecastToday(hours, now) {
  if (!hours) return { total: null, done: null };
  const day = (t) => `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`;
  let total = 0;
  let done = 0;
  for (const [at, wh] of Object.entries(hours)) {
    const t = new Date(at);
    if (day(t) !== day(now)) continue;
    total += wh / 1000;
    if (t < now) done += wh / 1000;
  }
  return total > 0 ? { total, done } : { total: null, done: null };
}

// The hours the household sleeps, for what the house uses meanwhile.
export const NIGHT = { from: 22, to: 6 };
const HOUR_MS = 3_600_000;
const NIGHT_LATE_MS = 15 * 60_000; // Home Assistant writes an hour's statistics after it ended, and the backend asks every 5 minutes

/** The last night that is over, in the browser's time zone. */
export function lastNight(now) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), NIGHT.to);
  if (now - end < NIGHT_LATE_MS) end.setDate(end.getDate() - 1);
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1, NIGHT.from);
  return { start: start.getTime(), end: end.getTime() };
}

/**
 * One statistic's change in that time, or null. A meter that was away writes no
 * hours and adds what it missed to its next one, so the first and the last hour
 * must be there, except for an inverter, which may be off in the dark (sleeps).
 */
function between(row, { start, end }, sleeps) {
  const hours = Object.keys(row || {}).map(Number).filter((at) => at >= start && at < end);
  const whole = hours.some((at) => at < start + HOUR_MS) && hours.some((at) => at >= end - HOUR_MS);
  return whole || sleeps ? hours.reduce((total, at) => total + row[at], 0) : null;
}

/**
 * What the house used: all that came in, less what went out. `of` gives one
 * statistic's total. Every configured part must be known; a part that is not
 * configured counts as 0.
 */
function houseUse(s, of, solarOf = of) {
  const imports = s.grid.flatMap((g) => g.import);
  const parts = [s.solar.map((x) => solarOf(x.energy)), imports.map((id) => of(id)), s.battery.map((b) => of(b.out)),
    s.grid.flatMap((g) => g.export).map((id) => of(id)), s.battery.map((b) => of(b.in))].map(sum0);
  if (!imports.length || parts.includes(null)) return null;
  const [solar, imported, out, exported, into] = parts;
  return Math.max(0, solar + imported + out - exported - into);
}

/**
 * Builds d.energy and d.utilities. `snap` is /api/ha/energy (or null), `map`
 * the configuration's energy slots, `names` entity id -> display name,
 * `devices` entity id -> name of the device it belongs to, `costMap` the
 * configuration's sources of today's costs.
 */
export function buildEnergy(snap, states, map, names = {}, now = new Date(), devices = {}, costMap = {}) {
  const s = snap || { solar: [], grid: [], battery: [], gas: [], water: [], home: [], devices: [], today: {}, forecast: null };
  const today = (id) => (id && Number.isFinite(s.today[id]) ? s.today[id] : null);
  const solar = slot(states, map.solar, () => sum(s.solar.map((x) => settingsPower(states, x.power))));
  const grid = slot(states, map.grid, () => sum(s.grid.map((x) => settingsPower(states, x.power))));
  const battPower = slot(states, map.battPower, () => sum(s.battery.map((x) => settingsPower(states, x.power))));
  const battSoc = slot(states, map.battSoc, () => (s.battery[0] ? reading(states, s.battery[0].soc) : null));
  // The house uses what comes in: solar, the grid (positive is import) and the battery (positive is discharge).
  const house = slot(states, map.house, () => {
    const own = sum(s.home.map((x) => settingsPower(states, x.power)));
    if (own !== null) return own;
    const parts = [solar, grid, s.battery.length ? battPower : 0];
    return parts.every((v) => v !== null) && (solar !== null || grid !== null) ? Math.max(0, parts.reduce((a, b) => a + b, 0)) : null;
  });

  const solarToday = s.solar.length ? sum(s.solar.map((x) => today(x.energy))) : null;
  const imported = s.grid.length ? sum(s.grid.flatMap((g) => g.import.map(today))) : null;
  const exported = s.grid.length ? sum(s.grid.flatMap((g) => g.export.map(today))) : null;
  const consumed = houseUse(s, today);
  const hours = s.hours || {}; // not from a backend of before v0.31
  const dark = lastNight(now);
  const night = houseUse(s, (id) => between(hours[id], dark), (id) => (hours[id] || today(id) !== null ? between(hours[id], dark, true) : null));
  // What the house used without the grid, and what it used of its own solar power: without a battery the same
  // kWh, but each a share of something else (of all that was used, of all that the panels made).
  const own = consumed !== null && imported !== null ? Math.max(0, consumed - imported) : null;
  const solarHome = solarToday !== null && exported !== null ? Math.max(0, solarToday - exported) : null;
  const fc = forecastToday(s.forecast, now);

  // The name from the Energy settings, else the device's: its meter's own name adds nothing. A device with
  // several meters keeps their full names, to tell them apart.
  const meters = (id) => s.devices.filter((x) => devices[x.energy] === devices[id]).length;
  const label = (id) => (devices[id] && meters(id) === 1 ? devices[id] : names[id] || id);
  const top = s.devices
    .map((dev) => ({ name: dev.name || label(dev.energy), kwh: today(dev.energy) }))
    .filter((dev) => dev.kwh !== null)
    .sort((a, b) => b.kwh - a.kwh)
    .slice(0, 3);

  const volume = (id) => {
    const unit = states[id] && states[id].a && states[id].a.unit_of_measurement;
    return VOLUME.includes(unit) ? 'm³' : 'kWh'; // Home Assistant converted volume to m³ and energy to kWh
  };
  const flow = (id) => {
    const st = id && states[id];
    const v = st && !OFF.includes(st.s) ? numeric(st.s) : undefined;
    if (v === undefined) return null;
    return { value: v, unit: String((st.a && st.a.unit_of_measurement) || '') };
  };
  const gas = s.gas.length ? { today: sum(s.gas.map((g) => today(g.energy))), unit: volume(s.gas[0].energy) } : null;
  const water = s.water.length ? { today: sum(s.water.map((w) => today(w.energy))), unit: 'm³', flow: flow(s.water[0].rate) } : null;

  return {
    energy: {
      live: true,
      house,
      solar,
      grid,
      battery: s.battery.length || map.battSoc !== 'auto' || map.battPower !== 'auto'
        ? (battSoc === null && battPower === null ? null : { soc: battSoc, power: battPower, capacity: s.battery[0] ? s.battery[0].capacity : null })
        : null,
      today: { solar: solarToday, imported, exported, consumed },
      balance: {
        own,
        autarky: consumed > 0 && own !== null ? clampPct((100 * own) / consumed) : null,
        solarHome,
        solarUsed: solarToday > 0 && solarHome !== null ? clampPct((100 * solarHome) / solarToday) : null,
        forecastTotal: fc.total,
        forecastDone: fc.done,
        forecastPct: fc.total && solarToday !== null ? clampPct((100 * solarToday) / fc.total) : null,
        consumed,
        night,
      },
      consumption: { today: consumed, top },
    },
    utilities: gas || water ? { gas, water } : null,
    costs: buildCosts(s.costs, today, states, costMap),
  };
}
