// What today, this month or this year cost: electricity, what was fed back,
// gas, water, what the supplier charges for returned power, and the fixed
// costs. Always one span at a time, from its first day until now. Every amount comes
// from Home Assistant (its Energy settings, a sensor or a helper a person
// chose) or is typed in the settings. An amount without a source is left out,
// and one that is unavailable is never counted as 0.
import { COST_FIXED, COST_PERIODS, COST_SLOTS, costSpan } from './config.js';

const SYMBOLS = { '€': 'EUR', '$': 'USD', '£': 'GBP' };
const CODES = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'CAD', 'AUD', 'NZD'];
// What a price can be per, as a unit or a name says it, in English and Dutch.
const PERIOD_WORDS = { day: ['day', 'daily', 'd', 'dag'], month: ['month', 'monthly', 'mo', 'maand', 'mnd'], year: ['year', 'yearly', 'yr', 'a', 'jaar'] };
const PER = { kwh: 'kwh', 'm³': 'm3', m3: 'm3', ...Object.fromEntries(Object.entries(PERIOD_WORDS).flatMap(([per, words]) => words.map((w) => [w, per]))) };

/** The currency a unit stands for, or '' (a price per kWh is not an amount). */
export function currencyOf(unit) {
  const u = String(unit || '').trim();
  return SYMBOLS[u] || (/^[A-Z]{3}$/.test(u) ? u : '');
}

/**
 * What a sensor or helper says about money: { currency, per }, or null when it
 * is something else. `per` is kwh, m3, day, month or year for a price such as
 * EUR/kWh, and null for an amount. Some helpers have only the unit.
 */
export function moneyOf(attributes) {
  const [unit, per, more] = String((attributes && attributes.unit_of_measurement) || '').split('/').map((x) => x.trim());
  const currency = currencyOf(unit);
  if (!currency || more !== undefined) return null;
  if (per !== undefined) return CODES.includes(currency) && Object.hasOwn(PER, per.toLowerCase()) ? { currency, per: PER[per.toLowerCase()] } : null;
  return attributes.device_class === 'monetary' || CODES.includes(currency) ? { currency, per: null } : null;
}

/** The period a name mentions ("Standing charge per year"), or null; with two of them nothing is certain. */
export function periodIn(name) {
  const words = String(name || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
  const found = COST_PERIODS.filter((per) => PERIOD_WORDS[per].some((w) => words.includes(w)));
  return found.length === 1 ? found[0] : null;
}

/** When a span (day, month or year) began, in the browser's time zone. */
export function spanStart(span, now) {
  if (span === 'day') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return new Date(now.getFullYear(), span === 'year' ? 0 : now.getMonth(), 1);
}

/** The days of a span until now, today included. */
export function spanDays(span, now) {
  if (span === 'day') return 1;
  return span === 'month' ? now.getDate() : Math.round((spanStart('day', now) - spanStart('year', now)) / 86_400_000) + 1; // rounded: a day can have 23 or 25 hours
}

/** What was used in a span of what an item is about: { value (null when unknown), unit, since }; null without a meter. */
export const usedIn = (d, slot, span) => ((d.used || {})[span] || {})[slot === 'fee' ? 'feed' : slot] || null;

const PER_UNIT = { kWh: 'kwh', 'm³': 'm3' };
/** What an item's price is per: kwh or m3, as the meter counts. */
export function perOf(d, slot) {
  const used = usedIn(d, slot, 'day');
  if (used) return PER_UNIT[used.unit] || null;
  return ['gas', 'water'].includes(slot) ? 'm3' : 'kwh';
}

/**
 * The sensors and helpers that fit a cost (a key of COST_KEYS), the helpers
 * first: [{ id, name, value, currency, per }]. Electricity, gas and water take a price per
 * kWh or m³, or a sensor with the amount of today, this month or this year; a
 * helper with an amount stands still, so it only fits the fixed costs. Home Assistant's own cost sensors
 * count on and on (`total`): they fit nothing.
 */
export function costChoices(d, key) {
  const use = COST_SLOTS.includes(key);
  const fits = (id, m) => !m.total && (use
    ? (m.per === null ? !id.startsWith('input_number.') : m.per === perOf(d, key))
    : m.per === null || COST_PERIODS.includes(m.per) || (key === 'fee' && m.per === 'kwh'));
  const rank = ({ id }) => (id.startsWith('input_number.') ? 0 : 1);
  return Object.entries(d.money || {}).filter(([id, m]) => fits(id, m)).map(([id, m]) => ({ id, ...m }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

const daysInMonth = (now) => new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
const daysInYear = (now) => (new Date(now.getFullYear(), 1, 29).getMonth() === 1 ? 366 : 365);

/** How many times a fixed amount per day, month or year fits in a span until now: whole days, today included. */
function timesIn(per, span, now) {
  if (per === 'day') return spanDays(span, now);
  if (per === 'year') return spanDays(span, now) / daysInYear(now);
  if (per !== 'month') return null;
  // Of a year: the months that are over, whatever their length, and this month's days.
  return (span === 'year' ? now.getMonth() : 0) + (span === 'day' ? 1 : now.getDate()) / daysInMonth(now);
}

const times = (price, used) => (price !== null && Number.isFinite(used) ? price * used : null);

/** The span's amount for electricity, gas, water or what was fed back (a credit: negative), or null when it is left out. */
function useCost(d, cfg, slot, span) {
  const choice = cfg.costs.map[slot];
  if (choice === null) return null;
  if (choice === 'auto') return ((d.costs || {})[span] || {})[slot] || null;
  const used = usedIn(d, slot, span);
  // `now`: counted with one price, also what was used before it changed.
  const priced = (price, currency) => {
    const value = times(price, used ? used.value : null);
    return { value: value === null || slot !== 'feed' ? value : 0 - value, currency, ...(used && used.since ? { since: used.since } : {}), ...(span === 'day' ? {} : { now: true }) };
  };
  if (typeof choice === 'object') return choice.amount === null ? null : priced(choice.amount, '');
  const m = (d.money || {})[choice];
  if (!m) return { value: null, currency: '' };
  if (m.per !== null) return priced(m.per === perOf(d, slot) ? m.value : null, m.currency);
  // A sensor counts one span only: what this month cost says nothing about today.
  const own = m.of || costSpan(cfg, slot);
  if (own !== span) return { value: null, currency: m.currency, only: own };
  // It may count what was fed back as positive or as negative.
  return { value: m.value === null ? null : (slot === 'feed' ? 0 - Math.abs(m.value) : m.value), currency: m.currency };
}

/** What a fixed cost says: { amount (null when unavailable), per, currency }, or null when nothing is filled in or chosen. */
export function givenCost(d, item) {
  if (!item.entity) return item.amount === null ? null : { amount: item.amount, per: item.per, currency: '' };
  const m = (d.money || {})[item.entity];
  return { amount: m ? m.value : null, per: (m && m.per) || item.per, currency: m ? m.currency : '' };
}

const fixedPart = ({ amount, per }, span, now) => times(amount, timesIn(per, span, now));

/** The fixed costs of a span until now: { value, currencies }, or null when there are none. The tax reduction is a credit. */
export function fixedIn(d, fixed, span, now) {
  const given = COST_FIXED.map((slot) => ({ slot, cost: givenCost(d, fixed[slot]) })).filter((x) => x.cost);
  if (!given.length) return null;
  const parts = given.map(({ slot, cost }) => {
    const v = fixedPart(cost, span, now);
    return v !== null && slot === 'credit' ? 0 - Math.abs(v) : v;
  });
  return { value: parts.includes(null) ? null : parts.reduce((a, b) => a + b, 0), currencies: given.map((x) => x.cost.currency) };
}

/**
 * The costs of today, this month or this year (`span`), or null when no source
 * gives one (then there is no card). { rows: [{ slot, value }], total, currency }:
 * a value is null when its sensor is unavailable or counts another span
 * (`only`), and then the total is null too. A credit is negative. The fixed
 * costs together are the row `fixed`. A row with `since` (ms) misses the days before.
 */
export function costsIn(d, cfg, span, now = new Date()) {
  const rows = COST_SLOTS.map((slot) => ({ slot, ...useCost(d, cfg, slot, span) })).filter((r) => 'value' in r);
  if (!rows.length) return null;
  const fee = givenCost(d, cfg.costs.fee);
  if (fee) {
    const used = usedIn(d, 'fee', span);
    const perKwh = fee.per === 'kwh';
    const value = perKwh ? times(fee.amount, used ? used.value : null) : fixedPart(fee, span, now);
    const at = rows.findIndex((r) => ['gas', 'water'].includes(r.slot)); // below the electricity
    rows.splice(at < 0 ? rows.length : at, 0, { slot: 'fee', value, currency: fee.currency, ...(perKwh && used && used.since ? { since: used.since } : {}), ...(perKwh && span !== 'day' ? { now: true } : {}) });
  }
  const fixed = fixedIn(d, cfg.costs.fixed, span, now);
  if (fixed) rows.push({ slot: 'fixed', value: fixed.value, currency: '' });
  const currencies = [...new Set(rows.map((r) => r.currency).concat(fixed ? fixed.currencies : []).filter(Boolean))];
  const known = currencies.length <= 1 && rows.every((r) => r.value !== null);
  return {
    rows,
    // With typed prices only: the currency the other sensors and helpers have.
    currency: currencies[0] || (Object.values(d.money || {})[0] || {}).currency || '',
    total: known ? rows.reduce((total, r) => total + r.value, 0) : null,
  };
}
