// What each day and each month changed in the statistics the costs are made of (energy.js costIds), for the bars on the
// costs card. Read-only. Home Assistant cuts days and months in its own time zone and aligns the start of a question to
// them; which day or month a row is, and what it cost, the browser works out. Three parts, each kept for a while:
//   days    the last month, per day
//   past    the same month a year ago until this day, per day
//   months  since January of last year, per month
import { shapeHours } from './energy.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const RETRY_MS = 30_000;
const UNITS = { energy: 'kWh', volume: 'm³' };
export const DAYS_BACK = 32;
// What each span shows. The parts of a day go on, so they are asked anew soonest.
const PARTS = { day: ['days'], month: ['months', 'past'], year: ['months', 'past'] };
const KEEP_MS = { days: 10 * 60_000, months: 30 * 60_000, past: HOUR_MS };
// The time zone is only known in the browser: as early, or as late, as it can be anywhere.
const ZONE_MS = 14 * HOUR_MS;

/** The question for a part: { period, start, end } in ms. */
export function rangeOf(part, at) {
  if (part === 'days') return { period: 'day', start: at - DAYS_BACK * DAY_MS };
  const early = new Date(at - ZONE_MS);
  const lastYear = early.getUTCFullYear() - 1;
  // The second of a month in UTC is still that month everywhere.
  if (part === 'months') return { period: 'month', start: Date.UTC(lastYear, 0, 2) };
  return { period: 'day', start: Date.UTC(lastYear, early.getUTCMonth(), 2), end: at + ZONE_MS - 365 * DAY_MS };
}

/** `ha` is from createHa(), `ids()` names the statistics, or null before they are known. read(span) answers the parts of that span as { part: { id: { start: change } } }, or null without an answer. */
export function createCostHistory({ ha, ids, now = Date.now }) {
  const kept = new Map(); // part -> { until, of (the ids it is for), answer (a promise) }

  function one(part, stats) {
    const at = now();
    const old = kept.get(part);
    if (old && old.until > at && old.of === stats.join()) return old.answer;
    const { period, start, end } = rangeOf(part, at);
    const entry = { until: at + KEEP_MS[part], of: stats.join() };
    entry.answer = ha.command('recorder/statistics_during_period', {
      start_time: new Date(start).toISOString(), ...(end ? { end_time: new Date(end).toISOString() } : {}), statistic_ids: stats, period, types: ['change'], units: UNITS,
    }).then((body) => shapeHours(body, stats), () => {
      entry.until = at + RETRY_MS;
      return null;
    });
    kept.set(part, entry);
    return entry.answer;
  }

  return {
    async read(span) {
      const stats = ids();
      if (!stats || !Object.hasOwn(PARTS, span)) return null;
      if (!stats.length) return Object.fromEntries(PARTS[span].map((part) => [part, {}]));
      const answers = await Promise.all(PARTS[span].map((part) => one(part, stats)));
      return answers.includes(null) ? null : Object.fromEntries(PARTS[span].map((part, i) => [part, answers[i]]));
    },
  };
}
