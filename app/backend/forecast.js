// The weather's forecast, read-only. Home Assistant sends it to who subscribes to a weather entity
// (weather/subscribe_forecast, its weather integration of 2026.12.3; no admin user needed): at once, and again when
// the source has a new one. The browser gets the hours and the days, and who made the forecast. Never the
// entity: its name is often the town.
import { clearText } from './sensitive.js';

/** What Home Assistant calls the weather; another word is left out. The page has a picture and a word for each (live.js). */
export const CONDITIONS = Object.freeze(['clear-night', 'cloudy', 'exceptional', 'fog', 'hail', 'lightning', 'lightning-rainy', 'partlycloudy', 'pouring', 'rainy', 'snowy', 'snowy-rainy', 'sunny', 'windy', 'windy-variant']);
const HOURS_MAX = 24;
const DAYS_MAX = 7;
const HOUR_MS = 3_600_000;
const OLD_MS = 2 * HOUR_MS; // a source without news for this long is asked again: its entity may have been made anew
// supported_features of a weather entity.
const DAILY = 1;
const HOURLY = 2;
const HALF_DAILY = 4;

const between = (low, high) => (v) => (typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high ? v : null);
const degrees = between(-150, 150);
const amount = between(0, 2000);
const percent = between(0, 100);

const list = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object' && !Number.isNaN(Date.parse(x.datetime)));
const shared = (x) => ({ at: Date.parse(x.datetime), condition: CONDITIONS.includes(x.condition) ? x.condition : null, rain: amount(x.precipitation), chance: percent(x.precipitation_probability) });

/** The coming hours, the one that runs included. Some sources go by three hours at a time. */
export function shapeHours(raw, now) {
  const all = list(raw).map((x) => ({ ...shared(x), temp: degrees(x.temperature) })).sort((x, y) => x.at - y.at);
  const over = (x, i) => (all[i + 1] ? all[i + 1].at : x.at + (i ? x.at - all[i - 1].at : HOUR_MS)); // the last one lasts as long as the one before it
  return all.filter((x, i) => over(x, i) > now).slice(0, HOURS_MAX);
}

/** The coming days with their highest and lowest temperature. */
export const shapeDays = (raw) => list(raw).map((x) => ({ ...shared(x), high: degrees(x.temperature), low: degrees(x.templow) }))
  .sort((a, b) => a.at - b.at).slice(0, DAYS_MAX);

/** A source that has days and nights apart: each day with the night after it, whose temperature is the lowest. */
export function shapeHalfDays(raw) {
  const all = list(raw).sort((a, b) => Date.parse(a.datetime) - Date.parse(b.datetime));
  return shapeDays(all.flatMap((x, i) => (x.is_daytime === true ? [{ ...x, templow: all[i + 1] && all[i + 1].is_daytime === false ? all[i + 1].temperature : null }] : [])));
}

/** The weather entity whose forecast counts: the page shows the temperature of the same one (setWeather in live.js). */
export function weatherOf(entries) {
  const own = (id) => (id === 'weather.forecast_home' ? 0 : 1);
  return entries.filter(([, st]) => st && !['unavailable', 'unknown'].includes(st.s)).map(([id]) => id)
    .sort((a, b) => own(a) - own(b) || (a < b ? -1 : 1))[0] || null;
}

/**
 * `subscribe(type, entity)` gives the id of the subscription and `unsubscribe(id)` ends one; `weathers()` lists the
 * weather entities the browsers may see, as [id, state].
 */
export function createForecast({ subscribe, unsubscribe, weathers, now = Date.now }) {
  const subs = new Map(); // subscription id -> its kind
  let from = null; // the entity
  let bits = 0;
  let away = false; // it was gone in between
  let heardAt = 0;
  let got = {}; // kind -> what Home Assistant sent last

  /** Follow the entity that counts now. Called with every full list of states, when a weather entity changed, and now and then. */
  function follow() {
    const all = weathers();
    const id = weatherOf(all);
    if (!id) {
      away = true;
      return;
    }
    const raw = Number((all.find(([x]) => x === id)[1].a || {}).supported_features) || 0;
    if (id === from && raw === bits && !away && subs.size && now() - heardAt < OLD_MS) return;
    subs.forEach((kind, n) => unsubscribe(n));
    subs.clear();
    if (id !== from) got = {};
    [from, bits, away, heardAt] = [id, raw, false, now()];
    const kinds = [bits & HOURLY ? 'hourly' : null, bits & DAILY ? 'daily' : bits & HALF_DAILY ? 'twice_daily' : null].filter(Boolean);
    kinds.forEach((kind) => subs.set(subscribe(kind, id), kind));
  }

  return {
    follow,
    /** An event of one of the subscriptions: true when it was. */
    take(id, event) {
      if (!subs.has(id)) return false;
      heardAt = now();
      if (event && Array.isArray(event.forecast)) got = { ...got, [subs.get(id)]: event.forecast };
      return true;
    },
    /** The answer to a subscription: a refused one is tried again later. True when it was one. */
    answered(id, ok) {
      if (!subs.has(id)) return false;
      if (!ok) subs.delete(id);
      return true;
    },
    /** The connection is gone, and the subscriptions with it. What came before stays: a forecast holds for hours. */
    lost() {
      subs.clear();
      away = true;
    },
    /** What the browser gets; empty lists when there is no forecast. */
    get() {
      const found = weathers().find(([id]) => id === from);
      const a = (found && found[1].a) || {};
      return {
        hours: shapeHours(got.hourly, now()),
        days: got.daily ? shapeDays(got.daily) : shapeHalfDays(got.twice_daily),
        unit: a.temperature_unit === '°F' ? '°F' : '°C',
        rainUnit: a.precipitation_unit === 'in' ? 'in' : 'mm',
        by: clearText(a.attribution, 90),
      };
    },
  };
}
