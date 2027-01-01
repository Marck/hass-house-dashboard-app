// Energy, read-only (step 7): what Home Assistant's Energy settings name, today's
// totals of those statistics, this month's and this year's of what costs money,
// the last hours of what the house used, and the solar forecast. Every parameter sent to
// Home Assistant is built here from its own Energy settings; nothing comes from a
// request. Statistic ids are checked against the entity id format before use.

const STAT_ID = /^[a-z_]+\.[a-z0-9_]+$/;
const REFRESH_MS = 5 * 60_000; // Home Assistant writes statistics every 5 minutes
const HOUR_MS = 3_600_000;
// The last whole night, also just before the next one is over and when the clock goes back.
const HOURS_BACK = 36;
const DAY_MS = 24 * HOUR_MS;
const RETRY_MS = 5_000; // cheap while not connected: the command is refused locally
// The first minutes of a day Home Assistant has no total of it yet: the last ones stay, for no longer than this.
const KEEP_MS = 15 * 60_000;
const EARLY_MS = 60_000;
// Today's change, converted by Home Assistant itself.
const UNITS = { energy: 'kWh', volume: 'm³' };

const id = (value) => (typeof value === 'string' && STAT_ID.test(value) ? value : null);

/** Power as the Energy settings describe it: one sensor, an inverted one, or an in/out pair. */
function power(source, own = 'stat_rate') {
  const cfg = source.power_config || {};
  const rate = id(cfg.stat_rate) || id(source[own]);
  if (rate) return { rate };
  if (id(cfg.stat_rate_inverted)) return { rate: id(cfg.stat_rate_inverted), inverted: true };
  if (id(cfg.stat_rate_from) || id(cfg.stat_rate_to)) return { from: id(cfg.stat_rate_from), to: id(cfg.stat_rate_to) };
  return null;
}

const list = (v) => (Array.isArray(v) ? v : []);

/**
 * The Energy settings in the shape the dashboard uses. Grid in both the current
 * and the older shape (flow_from and flow_to lists, one entry per tariff).
 */
export function shapePrefs(prefs) {
  const out = { solar: [], grid: [], battery: [], gas: [], water: [], home: [], devices: [] };
  const sources = (prefs && Array.isArray(prefs.energy_sources)) ? prefs.energy_sources : [];
  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    if (s.type === 'solar' && id(s.stat_energy_from)) out.solar.push({ energy: id(s.stat_energy_from), power: power(s), forecast: Array.isArray(s.config_entry_solar_forecast) && s.config_entry_solar_forecast.length > 0 });
    else if (s.type === 'grid') {
      const imports = [id(s.stat_energy_from), ...list(s.flow_from).map((f) => id(f && f.stat_energy_from))].filter(Boolean);
      const exports = [id(s.stat_energy_to), ...list(s.flow_to).map((f) => id(f && f.stat_energy_to))].filter(Boolean);
      const legacyPower = list(s.power).map((p) => p && power(p)).find(Boolean) || null;
      if (imports.length || exports.length) out.grid.push({ import: imports, export: exports, power: power(s) || legacyPower });
    } else if (s.type === 'battery' && (id(s.stat_energy_from) || id(s.stat_energy_to))) {
      out.battery.push({ out: id(s.stat_energy_from), in: id(s.stat_energy_to), power: power(s), soc: id(s.stat_soc), capacity: Number.isFinite(s.capacity) ? s.capacity : null });
    } else if ((s.type === 'gas' || s.type === 'water') && id(s.stat_energy_from)) out[s.type].push({ energy: id(s.stat_energy_from), rate: id(s.stat_rate) });
    else if (s.type === 'home' && id(s.stat_energy_to)) out.home.push({ energy: id(s.stat_energy_to), power: power(s) });
  }
  for (const dev of (prefs && Array.isArray(prefs.device_consumption)) ? prefs.device_consumption : []) {
    if (dev && id(dev.stat_consumption)) out.devices.push({ energy: id(dev.stat_consumption), power: id(dev.stat_rate), name: typeof dev.name === 'string' ? dev.name.slice(0, 80) : null });
  }
  return out;
}

/**
 * The statistics that count what it costs, per meter the Energy settings name:
 * the one chosen there, else the sensor Home Assistant made for a meter with a
 * price (`made`: energy/info, meter -> cost sensor). A kind with a meter that
 * has neither is left out: a part of the costs would look like all of them.
 */
export function shapeCosts(prefs, made) {
  const out = { power: [], feed: [], gas: [], water: [] };
  const add = (kind, meter, own) => {
    if (id(meter)) out[kind].push(id(own) || id(made && made[meter]));
  };
  for (const s of (prefs && Array.isArray(prefs.energy_sources)) ? prefs.energy_sources : []) {
    if (!s || typeof s !== 'object') continue;
    if (s.type === 'grid') {
      add('power', s.stat_energy_from, s.stat_cost);
      add('feed', s.stat_energy_to, s.stat_compensation);
      list(s.flow_from).forEach((f) => f && add('power', f.stat_energy_from, f.stat_cost));
      list(s.flow_to).forEach((f) => f && add('feed', f.stat_energy_to, f.stat_compensation));
    } else if (s.type === 'gas' || s.type === 'water') add(s.type, s.stat_energy_from, s.stat_cost);
  }
  return Object.fromEntries(Object.entries(out).map(([kind, list]) => [kind, list.includes(null) ? [] : list]));
}

/** Every statistic whose total today is wanted. */
export function statIds(shape) {
  const ids = [
    ...shape.solar.map((s) => s.energy),
    ...shape.grid.flatMap((g) => [...g.import, ...g.export]),
    ...shape.battery.flatMap((b) => [b.in, b.out]),
    ...shape.gas.map((g) => g.energy), ...shape.water.map((w) => w.energy),
    ...shape.home.map((h) => h.energy), ...shape.devices.map((d) => d.energy),
    ...Object.values(shape.costs || {}).flat(),
  ];
  return [...new Set(ids.filter(Boolean))];
}

/** The statistics a cost of this month or year is made of: what costs money, and the meters a price is counted with. */
export function costIds(shape) {
  return [...new Set([
    ...shape.grid.flatMap((g) => [...g.import, ...g.export]),
    ...shape.gas.map((g) => g.energy), ...shape.water.map((w) => w.energy),
    ...Object.values(shape.costs || {}).flat(),
  ].filter(Boolean))];
}

/** The statistics that together give what the house used: solar, grid and battery. */
export function flowIds(shape) {
  return [...new Set([
    ...shape.solar.map((s) => s.energy),
    ...shape.grid.flatMap((g) => [...g.import, ...g.export]),
    ...shape.battery.flatMap((b) => [b.in, b.out]),
  ].filter(Boolean))];
}

/** Change per hour as { statistic id: { start in ms: kWh } }, for the ids asked for only. */
export function shapeHours(result, ids) {
  const out = {};
  for (const stat of ids) {
    const rows = result && Array.isArray(result[stat]) ? result[stat] : [];
    const known = rows.filter((r) => r && Number.isInteger(r.start) && Number.isFinite(r.change));
    if (known.length) out[stat] = Object.fromEntries(known.map((r) => [r.start, r.change]));
  }
  return out;
}

/** When a statistic's first row starts, in ms, or null without one. */
const firstStart = (result, stat) => {
  const starts = ((result && Array.isArray(result[stat])) ? result[stat] : []).map((r) => r && r.start).filter(Number.isInteger);
  return starts.length ? Math.min(...starts) : null;
};

/** Every entity the energy screen reads a live state of, or a unit from: the Energy settings name them all. */
export function entityIds(shape) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === 'string' && STAT_ID.test(v)) out.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(shape);
  return out;
}

/** The forecast's hours (ISO time -> Wh), all forecast entries added together. */
export function shapeForecast(result) {
  const hours = {};
  for (const entry of Object.values(result || {})) {
    for (const [at, wh] of Object.entries((entry && entry.wh_hours) || {})) {
      if (Number.isFinite(wh) && !Number.isNaN(Date.parse(at))) hours[at] = (hours[at] || 0) + wh;
    }
  }
  return Object.keys(hours).length ? hours : null;
}

/** `ha` is from createHa(). snapshot() is what /api/ha/energy serves, or null before the first load. */
/** `onIds()` runs when the set of entities the Energy settings name changes. */
export function createEnergy({ ha, timers = globalThis, now = Date.now, log = console, onIds = () => {} }) {
  let snap = null;
  let timer = null;
  let stopped = false;
  let began = { day: 0, days: new Map() }; // statistic id -> its first day in ms, or null when that is before last year

  /** What each statistic changed in this calendar day, month or year; null when Home Assistant does not know. */
  async function changes(ids, period) {
    const out = {};
    for (const stat of ids) {
      try {
        const r = await ha.command('recorder/statistic_during_period', { statistic_id: stat, types: ['change'], calendar: { period }, units: UNITS });
        out[stat] = r && Number.isFinite(r.change) ? r.change : null;
      } catch {
        out[stat] = null; // no statistics (yet) for this one: shown as unavailable
      }
    }
    return out;
  }

  /**
   * The first day of the statistics that began this year or last: { id: ms }. A year of
   * a meter that is there since March is not a whole year, and the card says so.
   * Asked once a day per statistic: a first day only changes when older days are
   * added in Home Assistant. It looks back to before last year began anywhere, as
   * the time zone is only known in the browser.
   */
  async function firstDays(ids) {
    const at = now() - 14 * HOUR_MS;
    const day = Math.floor(at / DAY_MS);
    if (began.day !== day) began = { day, days: new Map() };
    const from = Date.UTC(new Date(at).getUTCFullYear() - 2, 11, 1);
    const rows = (start, stats, period, end) => ha.command('recorder/statistics_during_period', { start_time: new Date(start).toISOString(), ...(end ? { end_time: new Date(end).toISOString() } : {}), statistic_ids: stats, period, types: ['change'], units: UNITS });
    const asked = ids.filter((stat) => !began.days.has(stat));
    const months = asked.length ? await rows(from, asked, 'month') : {};
    for (const stat of asked) {
      const month = firstStart(months, stat);
      if (month === null) continue; // nothing counted yet
      const old = month < from + 2 * DAY_MS;
      began.days.set(stat, old ? null : firstStart(await rows(month, [stat], 'day', month + 32 * DAY_MS), stat) || month);
    }
    return Object.fromEntries(ids.filter((stat) => began.days.get(stat)).map((stat) => [stat, began.days.get(stat)]));
  }

  /** This month's and this year's changes with the days they began, or nothing: without those days a part would look whole. */
  async function longer(ids) {
    try {
      return { since: await firstDays(ids), month: await changes(ids, 'month'), year: await changes(ids, 'year') };
    } catch {
      return { since: {}, month: {}, year: {} };
    }
  }

  /** Whether a day has just begun: every total there was, minutes ago, is unknown now. A sensor that is away is not every one, or is for longer. */
  function tooEarly(today, at) {
    const had = snap && at - snap.at < KEEP_MS ? Object.keys(snap.today).filter((stat) => snap.today[stat] !== null) : [];
    return had.length > 0 && had.every((stat) => today[stat] === null);
  }

  /** Resolves to how long to wait before the next load. */
  async function load() {
    const at = now(); // the totals are of this moment's day, also when it ends while they are asked
    const prefs = await ha.command('energy/get_prefs');
    const info = await ha.command('energy/info').catch(() => null); // without it only the costs are missing
    const shape = { ...shapePrefs(prefs), costs: shapeCosts(prefs, info && info.cost_sensors) };
    const today = await changes(statIds(shape), 'day');
    if (tooEarly(today, at)) return EARLY_MS;
    const { since, month, year } = await longer(costIds(shape));
    const flows = flowIds(shape);
    let hours = {};
    if (flows.length) {
      try {
        // Whole hours, in UTC: which of them were at night depends on the time zone, which the browser knows.
        const from = Math.floor(now() / HOUR_MS - HOURS_BACK) * HOUR_MS;
        hours = shapeHours(await ha.command('recorder/statistics_during_period', { start_time: new Date(from).toISOString(), statistic_ids: flows, period: 'hour', types: ['change'], units: UNITS }), flows);
      } catch {
        hours = {};
      }
    }
    let forecast = null;
    if (shape.solar.some((s) => s.forecast)) {
      try {
        forecast = shapeForecast(await ha.command('energy/solar_forecast'));
      } catch {
        forecast = null;
      }
    }
    const before = snap ? [...entityIds(snap)].sort().join() : '';
    snap = { ...shape, today, month, year, since, hours, forecast, at };
    if ([...entityIds(shape)].sort().join() !== before) onIds();
    return REFRESH_MS;
  }

  function tick() {
    timer = null;
    if (stopped) return;
    load().then((wait) => {
      if (!stopped) timer = timers.setTimeout(tick, wait);
    }, (error) => {
      if (error.message !== 'not connected') log.warn(`energy: not loaded (${error.message.startsWith('refused') ? 'refused' : error.message.slice(0, 40)})`);
      if (!stopped) timer = timers.setTimeout(tick, RETRY_MS);
    });
  }

  return {
    start() {
      stopped = false;
      if (!timer) tick();
    },
    stop() {
      stopped = true;
      timers.clearTimeout(timer);
      timer = null;
    },
    snapshot: () => snap,
    ids: () => (snap ? entityIds(snap) : new Set()), // the totals, the hours and the forecast hold numbers only
  };
}
