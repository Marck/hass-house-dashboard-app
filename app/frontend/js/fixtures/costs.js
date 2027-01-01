// The demo's costs of the days and months before: made-up amounts that follow the seasons, no measurements.
// Shaped like /api/ha/costs (backend: cost-history.js) and d.costOf (energy-live.js).
const MONTHS = {
  feed: [1, 3, 9, 15, 19, 21, 20, 17, 11, 5, 2, 1],
  gas: [112, 98, 81, 47, 24, 13, 11, 12, 22, 46, 79, 104],
  water: [11, 10, 11, 11, 13, 14, 15, 14, 12, 11, 11, 11],
};
const LAST_YEAR = 1.08; // it was a little more then
const idOf = (slot) => `sensor.demo_${slot}_cost`;

const ofMonth = (slot, at, now) => MONTHS[slot][at.getMonth()] * (at.getFullYear() < now.getFullYear() ? LAST_YEAR : 1);
/** A day's part of its month, some days more than others. */
const ofDay = (slot, at, now) => (ofMonth(slot, at, now) / new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate()) * (1 + 0.3 * Math.sin(at.getDate() * 1.9 + at.getMonth()));

export function demoCosts(now) {
  const [y, m, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const rows = (of, starts) => Object.fromEntries(Object.keys(MONTHS).map((slot) => [idOf(slot), Object.fromEntries(starts.map((at) => [at.getTime(), of(slot, at, now)]))]));
  const bySlot = (of) => Object.fromEntries(['power', 'feed', 'gas', 'water'].map((slot) => [slot, of(slot)]));
  return {
    costOf: {
      meters: bySlot(() => ({ ids: [], unit: '' })),
      priced: bySlot((slot) => ({ ids: MONTHS[slot] ? [idOf(slot)] : [], currency: 'EUR' })),
      since: {},
    },
    costHistory: {
      days: rows(ofDay, Array.from({ length: 32 }, (_, i) => new Date(y, m, day - i))),
      past: rows(ofDay, Array.from({ length: day }, (_, i) => new Date(y - 1, m, i + 1))),
      months: rows(ofMonth, Array.from({ length: 12 + m + 1 }, (_, i) => new Date(y - 1, i, 1))),
    },
  };
}
