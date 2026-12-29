// What today cost: electricity, what was fed back, gas, water and the fixed
// costs. The amounts come from Home Assistant (its Energy settings, or a sensor
// a person chose); the fixed costs and what the supplier charges for returned
// power are typed in the settings. An amount without
// a source is left out, and one that is unavailable is never counted as 0.
import { COST_FIXED, COST_SLOTS } from './config.js';

const SYMBOLS = { '€': 'EUR', '$': 'USD', '£': 'GBP' };
const CODES = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'CAD', 'AUD', 'NZD'];

/** The currency a unit stands for, or '' (a price per kWh is not an amount). */
export function currencyOf(unit) {
  const u = String(unit || '').trim();
  return SYMBOLS[u] || (/^[A-Z]{3}$/.test(u) ? u : '');
}

/** Whether a sensor can be an amount of money: some helpers have only the unit. */
export function isMoney(attributes) {
  const currency = currencyOf(attributes && attributes.unit_of_measurement);
  return Boolean(currency) && (attributes.device_class === 'monetary' || CODES.includes(currency));
}

const DAYS = {
  day: () => 1,
  month: (now) => new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(),
  year: (now) => (new Date(now.getFullYear(), 1, 29).getMonth() === 1 ? 366 : 365),
};

const perDay = ({ amount, per }, now) => amount / DAYS[per](now);

/** The fixed costs of one day, or null when none is filled in. The tax reduction is a credit. */
export function fixedToday(fixed, now) {
  const set = COST_FIXED.filter((slot) => fixed[slot].amount !== null);
  if (!set.length) return null;
  return set.reduce((total, slot) => total + (slot === 'credit' ? -1 : 1) * perDay(fixed[slot], now), 0);
}

/** What the supplier charges for the power returned today (`exported` kWh); null when that is unknown. */
function feeToday(fee, exported, now) {
  if (fee.per !== 'kwh') return perDay(fee, now);
  return Number.isFinite(exported) ? fee.amount * exported : null;
}

/**
 * Today's costs, or null when no source gives one (then there is no card).
 * { rows: [{ slot, value }], total, currency, fixed }: a value is null when its
 * sensor is unavailable, and then the total is null too. A credit is negative.
 */
export function costsToday(d, cfg, now = new Date()) {
  const rows = COST_SLOTS.filter((slot) => cfg.costs.map[slot] !== null && d.costs && d.costs[slot])
    .map((slot) => ({ slot, ...d.costs[slot] }));
  if (!rows.length) return null;
  if (cfg.costs.fee.amount !== null) {
    const today = (d.energy && d.energy.today) || {};
    const at = rows.findIndex((r) => ['gas', 'water'].includes(r.slot)); // below the electricity
    rows.splice(at < 0 ? rows.length : at, 0, { slot: 'fee', value: feeToday(cfg.costs.fee, today.exported, now), currency: '' });
  }
  const currencies = [...new Set(rows.map((r) => r.currency).filter(Boolean))];
  const fixed = fixedToday(cfg.costs.fixed, now);
  const known = currencies.length <= 1 && rows.every((r) => r.value !== null);
  return {
    rows,
    currency: currencies[0] || '',
    fixed,
    total: known ? rows.reduce((total, r) => total + r.value, fixed || 0) : null,
  };
}
