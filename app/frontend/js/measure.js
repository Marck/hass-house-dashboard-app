// What this device measures of itself, for the checks on a real tablet or
// phone (docs/device-testing.md): Safari there has no console. Times and
// counts only, kept on the device; never what was tapped or switched. No DOM
// here: main.js passes in the clock and the storage, so it is tested in Node.

/** The budgets of docs/device-testing.md, in milliseconds. `first`: right after the browser itself started. */
export const BUDGET = {
  tablet: { open: 3000, first: 6000, tap: 200, shown: 2000, back: 15_000 },
  phone: { open: 2000, first: 4000, tap: 100, shown: 2000, back: 15_000 },
};
export const DAYS = 7;
const KEEP = 200; // measurements, and starts
const DAY_MS = 86_400_000;
const NO_ANSWER_MS = 30_000; // a change this long after a command came from something else
const SLOW_SHARE = 0.05; // one tap in twenty may take longer than the budget
const TAPS_MIN = 1 / SLOW_SHARE; // fewer taps than this say too little

const isTime = (ms) => Number.isFinite(ms) && ms >= 0;
const add = (list, ms) => {
  if (!isTime(ms)) return;
  list.push(ms);
  if (list.length > KEEP) list.shift();
};
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];

/** The starts in the storage, oldest first; anything else in there is dropped. */
const readStarts = (raw, now) => (Array.isArray(raw) ? raw : [])
  .filter((x) => x && Number.isFinite(x.at) && x.at <= now && typeof x.build === 'string')
  .map(({ at, build, renewed }) => ({ at, build, renewed: renewed === true }));
const lately = (starts, now) => starts.filter((x) => now - x.at < DAYS * DAY_MS);

/** `build` names the build this page runs (update.js, buildId); `store` keeps when the page was opened. */
export function createMeasure({ now = Date.now, store, build }) {
  const startedAt = now();
  const before = readStarts(store.read(), startedAt);
  // For a new version: the start before this one ran another build, however long ago that was.
  const renewed = before.length > 0 && before[before.length - 1].build !== build;
  const starts = [...lately(before, startedAt), { at: startedAt, build, renewed }].slice(-KEEP);
  store.write(starts);
  let open = null;
  let lostAt = null;
  const taps = [];
  const shown = [];
  const breaks = [];
  const sent = new Map(); // entity id -> when its command was sent; gone once the answer is on the screen
  const changed = new Set();

  return {
    /** The first screen was drawn, this long after the page was asked for. */
    opened(ms) { if (open === null && isTime(ms)) open = ms; },
    tapped(ms) { add(taps, ms); },
    sent(id) { sent.set(id, now()); },
    refused(id) { sent.delete(id); },
    changed(ids) { ids.forEach((id) => { if (sent.has(id)) changed.add(id); }); },
    /** The screen shows every change that came in. */
    drawn() {
      changed.forEach((id) => {
        const ms = now() - sent.get(id);
        if (ms < NO_ANSWER_MS) add(shown, ms);
        sent.delete(id);
      });
      changed.clear();
    },
    lost() { if (lostAt === null) lostAt = now(); },
    /** Awake again, or back on the network: from here on the dashboard can do something about it. */
    canReturn() { if (lostAt !== null) lostAt = now(); },
    back() {
      if (lostAt !== null) add(breaks, now() - lostAt);
      lostAt = null;
    },
    /** For the settings. `ok` is true, false (over the budget) or null (not measured, or not for the dashboard alone). */
    report(kind) {
      const goal = BUDGET[kind] || BUDGET.tablet;
      const recent = lately(starts, now());
      const slow = taps.filter((ms) => ms > goal.tap).length;
      const within = (ok) => (ok ? true : null);
      return {
        goal,
        since: { at: startedAt, ms: Math.max(0, now() - startedAt), renewed },
        starts: { count: recent.length, renewed: recent.filter((x) => x.renewed).length },
        open: { ms: open, ok: open !== null && open > goal.first ? false : within(open !== null && open <= goal.open) }, // in between: only right if the browser had just started
        taps: { count: taps.length, usual: taps.length ? middle(taps) : null, slow, ok: taps.length >= TAPS_MIN ? slow <= taps.length * SLOW_SHARE : null },
        shown: { count: shown.length, usual: shown.length ? middle(shown) : null, longest: shown.length ? Math.max(...shown) : null, ok: shown.length ? middle(shown) <= goal.shown : null },
        back: { count: breaks.length, longest: breaks.length ? Math.max(...breaks) : null, ok: breaks.length ? within(Math.max(...breaks) <= goal.back) : null },
      };
    },
  };
}
