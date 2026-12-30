// What today cost: electricity, what was fed back, gas, water, what the
// supplier charges for returned power, and the fixed costs. Every amount comes
// from Home Assistant (its Energy settings, a sensor or a helper a person
// chose) or is typed in the settings. An amount without a source is left out,
// and one that is unavailable is never counted as 0.
import { COST_FIXED, COST_PERIODS, COST_SLOTS } from './config.js';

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

/** What was used today of what an item is about: { value (null when unknown), unit }; null without a meter. */
export function usedToday(d, slot) {
  const today = (d.energy && d.energy.today) || {};
  const u = d.utilities || {};
  if (slot === 'power') return { value: today.imported, unit: 'kWh' };
  if (slot === 'feed' || slot === 'fee') return { value: today.exported, unit: 'kWh' };
  return u[slot] ? { value: u[slot].today, unit: u[slot].unit } : null;
}

const PER_UNIT = { kWh: 'kwh', 'm³': 'm3' };
/** What an item's price is per: kwh or m3, as the meter counts. */
export function perOf(d, slot) {
  const used = usedToday(d, slot);
  return used ? PER_UNIT[used.unit] || null : 'm3';
}

/**
 * The sensors and helpers that fit a cost (a key of COST_KEYS), the helpers
 * first: [{ id, name, value, currency, per }]. Electricity, gas and water take a price per
 * kWh or m³, or a sensor with today's amount; a helper with an amount stands
 * still, so it only fits the fixed costs. Home Assistant's own cost sensors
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

const DAYS = {
  day: () => 1,
  month: (now) => new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(),
  year: (now) => (new Date(now.getFullYear(), 1, 29).getMonth() === 1 ? 366 : 365),
};

const times = (price, used) => (price !== null && Number.isFinite(used) ? price * used : null);

/** Today's amount for electricity, gas, water or what was fed back (a credit: negative), or null when it is left out. */
function useCost(d, slot, choice) {
  if (choice === null) return null;
  if (choice === 'auto') return (d.costs && d.costs[slot]) || null;
  const used = usedToday(d, slot);
  const back = (v) => (v === null || slot !== 'feed' ? v : 0 - v);
  if (typeof choice === 'object') return choice.amount === null ? null : { value: back(times(choice.amount, used && used.value)), currency: '' };
  const m = (d.money || {})[choice];
  if (!m) return { value: null, currency: '' };
  // A sensor may count what was fed back as positive or as negative.
  if (m.per === null) return { value: m.value === null ? null : (slot === 'feed' ? 0 - Math.abs(m.value) : m.value), currency: m.currency };
  return { value: used && m.per === perOf(d, slot) ? back(times(m.value, used.value)) : null, currency: m.currency };
}

/** What a fixed cost says: { amount (null when unavailable), per, currency }, or null when nothing is filled in or chosen. */
export function givenCost(d, item) {
  if (!item.entity) return item.amount === null ? null : { amount: item.amount, per: item.per, currency: '' };
  const m = (d.money || {})[item.entity];
  return { amount: m ? m.value : null, per: (m && m.per) || item.per, currency: m ? m.currency : '' };
}

const perDay = ({ amount, per }, now) => (amount === null || !DAYS[per] ? null : amount / DAYS[per](now));

/** The fixed costs of one day: { value, currencies }, or null when there are none. The tax reduction is a credit. */
export function fixedToday(d, fixed, now) {
  const given = COST_FIXED.map((slot) => ({ slot, cost: givenCost(d, fixed[slot]) })).filter((x) => x.cost);
  if (!given.length) return null;
  const days = given.map(({ slot, cost }) => {
    const v = perDay(cost, now);
    return v !== null && slot === 'credit' ? 0 - Math.abs(v) : v;
  });
  return { value: days.includes(null) ? null : days.reduce((a, b) => a + b, 0), currencies: given.map((x) => x.cost.currency) };
}

/**
 * Today's costs, or null when no source gives one (then there is no card).
 * { rows: [{ slot, value }], total, currency }: a value is null when its sensor
 * is unavailable, and then the total is null too. A credit is negative. The
 * fixed costs together are the row `fixed`.
 */
export function costsToday(d, cfg, now = new Date()) {
  const rows = COST_SLOTS.map((slot) => ({ slot, ...useCost(d, slot, cfg.costs.map[slot]) })).filter((r) => 'value' in r);
  if (!rows.length) return null;
  const fee = givenCost(d, cfg.costs.fee);
  if (fee) {
    const value = fee.per === 'kwh' ? times(fee.amount, usedToday(d, 'fee').value) : perDay(fee, now);
    const at = rows.findIndex((r) => ['gas', 'water'].includes(r.slot)); // below the electricity
    rows.splice(at < 0 ? rows.length : at, 0, { slot: 'fee', value, currency: fee.currency });
  }
  const fixed = fixedToday(d, cfg.costs.fixed, now);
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
