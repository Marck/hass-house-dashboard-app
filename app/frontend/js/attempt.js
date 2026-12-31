// One failing piece never stops the rest. Without this, one value nobody
// foresaw (an entity without a state, an answer of another version) ended the
// whole drawing: the screen kept its old picture, and every later update too.
// Each card, each part of a sheet and each step of taking in new data runs
// through attempt(): what fails is left out or says so in its place.

const KEEP = 20;

/** What failed since the page was opened: name -> { message, times, at }. Shown in the diagnostics; tests assert it stays empty. */
export const failures = new Map();

/** Keep what went wrong. The first time it also goes to the console, with where it happened. */
export function noteFailure(name, err) {
  const message = String((err && err.message) || err).slice(0, 200);
  const before = failures.get(name);
  const same = Boolean(before) && before.message === message;
  if (!before && failures.size >= KEEP) return;
  failures.set(name, { message, times: same ? before.times + 1 : 1, at: Date.now() });
  if (!same) console.error(`${name}:`, err);
}

/** run(), or when it throws what `instead` gives. The name says in the diagnostics which piece it was. */
export function attempt(name, run, instead = () => undefined) {
  try {
    return run();
  } catch (err) {
    noteFailure(name, err);
    return instead();
  }
}
