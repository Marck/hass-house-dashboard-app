// The bars on the costs card: what each day or month cost, by the same rule as the amount above them (costsIn). What
// the statistics changed per day and month comes from the backend (cost-history.js), cut in Home Assistant's time zone.
// The prices a person typed or chose, and the fixed costs, are today's for every bar. A bar with an unknown part is no bar.
import { costsIn, spanStart } from './costs.js';
import { COST_SLOTS } from './config.js';
import { costParts } from './energy-live.js';

const HALF_DAY_MS = 43_200_000;
export const DAY_BARS = 31;
export const MONTH_BARS = 13; // the first is this month a year ago
const LEAST_DAYS = 7; // for an average that says something

const two = (n) => String(n).padStart(2, '0');
export const dayKey = (t) => `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`;
export const monthKey = (t) => dayKey(t).slice(0, 7);

/**
 * Part of the backend's answer as { date: { statistic id: change } }. A row starts at midnight in Home Assistant's
 * time zone; its noon is the same date in the browser's, unless that is half a world away.
 */
export function byDate(rows, key) {
  const out = {};
  for (const [id, starts] of Object.entries(rows || {})) {
    for (const [start, change] of Object.entries(starts || {})) {
      const date = key(new Date(Number(start) + HALF_DAY_MS));
      out[date] = { ...out[date], [id]: change };
    }
  }
  return out;
}

/** What changes cost in a day, month or year that ends on `end`: { value, since }, or null when a part is unknown. `since` (ms): a part began only then. */
function costOf(d, cfg, changed, span, end) {
  if (!changed) return null;
  const money = { ...d.money };
  COST_SLOTS.forEach((slot) => {
    const id = cfg.costs.map[slot];
    // A sensor with an amount says what it is now; this is what it changed then.
    if (typeof id === 'string' && money[id] && money[id].per === null) money[id] = { ...money[id], value: id in changed ? changed[id] : null, of: span };
  });
  const { used, costs } = costParts(d.costOf, changed, span, end);
  const out = costsIn({ ...d, money, used: { ...d.used, [span]: used }, costs: { [span]: costs } }, cfg, span, end);
  return out && out.total !== null ? { value: out.total, since: Math.max(...out.rows.map((r) => r.since || 0)) || null } : null;
}

/** Changes of several days or months together. */
function together(parts) {
  const out = {};
  parts.filter(Boolean).forEach((part) => Object.entries(part).forEach(([id, change]) => { out[id] = (out[id] || 0) + change; }));
  return out;
}

/** What the same part of last year cost: this month until this day, or the year until it. Null when a piece of it is missing. */
function lastYear(d, cfg, { months, past }, span, now) {
  const [y, m] = [now.getFullYear() - 1, now.getMonth()];
  const end = new Date(y, m, Math.min(now.getDate(), new Date(y, m + 1, 0).getDate()));
  const days = Array.from({ length: end.getDate() }, (_, i) => past[dayKey(new Date(y, m, i + 1))]);
  const before = span === 'year' ? Array.from({ length: m }, (_, i) => months[monthKey(new Date(y, i, 1))]) : [];
  if (!days[0] || before.some((x) => !x)) return null;
  const cost = costOf(d, cfg, together([...before, ...days]), span, end);
  return cost && !cost.since ? { value: cost.value, end } : null;
}

/**
 * The bars that go with what the card counts, oldest first, or null when there is nothing to compare with yet.
 *   day    the last 31 days
 *   month  the last 13 months
 *   year   the months of this year, each beside last year's
 * { bars: [{ at, value, since, running, ahead, before }], mean, past }: a value is null when it is not known, `running` is
 * today or this month, `ahead` is still to come; `mean` of the whole days, `past` { value, end } the same part of last year.
 */
export function costBars(d, cfg, span, now = new Date()) {
  const h = d.costHistory || {};
  if (!d.costOf || !(span === 'day' ? h.days : h.months)) return null;
  const [y, m, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const one = span === 'day' ? 'day' : 'month';
  const parts = { days: byDate(h.days, dayKey), months: byDate(h.months, monthKey), past: byDate(h.past, dayKey) };
  const live = costsIn(d, cfg, one, now);
  const cost = (at) => {
    if (at > now) return { value: null, ahead: true };
    const start = spanStart(one, now);
    if (at.getTime() === start.getTime() && live && live.total !== null) return { value: live.total, since: Math.max(...live.rows.map((r) => r.since || 0)) || null, running: true };
    const changed = one === 'day' ? parts.days[dayKey(at)] : parts.months[monthKey(at)];
    const end = one === 'day' ? at : new Date(at.getFullYear(), at.getMonth() + 1, 0);
    return { value: null, ...costOf(d, cfg, changed, one, at.getTime() === start.getTime() ? now : end), running: at.getTime() === start.getTime() };
  };
  let bars;
  if (span === 'day') bars = Array.from({ length: DAY_BARS }, (_, i) => new Date(y, m, day - DAY_BARS + 1 + i)).map((at) => ({ at, ...cost(at) }));
  else if (span === 'month') bars = Array.from({ length: MONTH_BARS }, (_, i) => new Date(y, m - MONTH_BARS + 1 + i, 1)).map((at) => ({ at, ...cost(at) }));
  else bars = Array.from({ length: 12 }, (_, i) => ({ at: new Date(y, i, 1), ...cost(new Date(y, i, 1)), before: cost(new Date(y - 1, i, 1)) }));
  const known = bars.flatMap((b) => [b, b.before]).filter((b) => b && b.value !== null);
  if (known.length < 2) return null;
  const whole = bars.filter((b) => b.value !== null && !b.running).map((b) => b.value);
  return {
    bars,
    mean: span === 'day' && whole.length >= LEAST_DAYS ? whole.reduce((a, b) => a + b, 0) / whole.length : null,
    past: span === 'day' ? null : lastYear(d, cfg, parts, span, now),
  };
}
