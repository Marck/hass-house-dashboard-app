// The weather ahead, as the server sends it (forecast.js there): which hours and days are still to come, and when it
// starts or stops raining. No DOM, so the rules are tested in Node.

const RAIN_FROM = { mm: 0.1, in: 0.004 }; // in an hour; less is not felt
const CHANCE_FROM = 50; // percent, for a source that gives no amounts
const WET = ['rainy', 'pouring', 'lightning-rainy', 'snowy', 'snowy-rainy', 'hail'];
const SNOW = ['snowy', 'snowy-rainy'];
const HOUR_MS = 3_600_000;
const AHEAD_MS = 12 * HOUR_MS;
export const HOURS_SHOWN = 12;
export const DAYS_SHOWN = 6; // today and five more

/** The picture for each of Home Assistant's conditions (icons.js). */
export const WEATHER_ICON = {
  'clear-night': 'moon', cloudy: 'cloud', exceptional: 'warning', fog: 'fog', hail: 'snowfall', lightning: 'storm', 'lightning-rainy': 'storm',
  partlycloudy: 'partly', pouring: 'pour', rainy: 'rain', snowy: 'snowfall', 'snowy-rainy': 'snowfall', sunny: 'sun', windy: 'wind', 'windy-variant': 'wind',
};

const timed = (list) => (Array.isArray(list) ? list : []).filter((x) => x && Number.isFinite(x.at));

/** The server's answer as d.forecast, or null when there is nothing in it. */
export function readForecast(body) {
  if (!body) return null;
  const [hours, days] = [timed(body.hours), timed(body.days)];
  return hours.length || days.length ? { hours, days, unit: body.unit === '°F' ? '°F' : '°C', rainUnit: body.rainUnit === 'in' ? 'in' : 'mm', by: typeof body.by === 'string' ? body.by : null } : null;
}

/** The hours that are not over yet. */
export function comingHours(forecast, now) {
  const all = forecast ? forecast.hours : [];
  const over = (x, i) => (all[i + 1] ? all[i + 1].at : x.at + (i ? x.at - all[i - 1].at : HOUR_MS)); // the last one lasts as long as the one before it
  return all.filter((x, i) => over(x, i) > now);
}

/** Today and the days after it. A source gives a day by a moment in it, at midnight or at noon. */
export function comingDays(forecast, now) {
  const today = new Date(now);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return forecast ? forecast.days.filter((x) => x.at >= start).slice(0, DAYS_SHOWN) : [];
}

/** Whether it rains or snows then: by the amount, else by the chance, else by the word. */
export function isWet(x, rainUnit = 'mm') {
  if (x.rain !== null && x.rain !== undefined) return x.rain >= RAIN_FROM[rainUnit];
  if (x.chance !== null && x.chance !== undefined) return x.chance >= CHANCE_FROM;
  return WET.includes(x.condition);
}

/**
 * The rain of the next twelve hours in one fact: { kind, at, snow }. `from` and `until` with their moment, `stays` when
 * it does not stop within that time, `dry`; null without enough hours to go by.
 */
export function rainAhead(hours, now, rainUnit) {
  const soon = hours.filter((x) => x.at < now + AHEAD_MS);
  if (!soon.length) return null;
  const whole = hours[hours.length - 1].at >= now + AHEAD_MS - 3 * HOUR_MS; // a source that stops sooner says nothing about the rest
  const wet = (x) => isWet(x, rainUnit);
  const first = soon.find(wet);
  if (!first) return whole ? { kind: 'dry', at: null, snow: false } : null;
  const snow = SNOW.includes(first.condition);
  if (first !== soon[0]) return { kind: 'from', at: first.at, snow };
  const dry = soon.find((x) => !wet(x));
  if (dry) return { kind: 'until', at: dry.at, snow };
  return whole ? { kind: 'stays', at: null, snow } : null;
}
