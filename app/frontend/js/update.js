// A screen that stays open (a shared screen) follows a new release by itself.
// Every minute an unused screen reads js/build-info.js, the file that names the
// build, and reloads once that is another build than the one it runs. No DOM
// here: main.js passes in what it needs, so the rules are tested in Node.

export const CHECK_MS = 60_000;
/** Untouched this long before a reload, and longer with an editor or the settings open. */
export const UNUSED_MS = 2 * 60_000;
export const EDITING_MS = 10 * 60_000;
/** Reloads for one build: a cache that keeps serving the old files must not make a screen reload for ever. */
export const TRIES_MAX = 3;

const FILE = '/js/build-info.js';

/** One name for a build: its version and its commit. */
export const buildId = ({ version, commit }) => `${version} ${commit}`;

/** The build a build-info.js names, as buildId() writes it, or null when the text is something else (a sign-in page). */
export function buildIn(text) {
  const field = (key) => (new RegExp(`^\\s*"?${key}"?:\\s*(["'])([\\w.+-]*)\\1`, 'm').exec(String(text)) || [])[2];
  const [version, commit] = [field('version'), field('commit')];
  return version && commit !== undefined ? buildId({ version, commit }) : null;
}

/**
 * Whether a reload disturbs nobody now. `usedAt` is the last touch, key or
 * scroll. An unlocked screen with a child lock waits until it locks itself
 * (a reload would lock it early), and a change that is not saved stays.
 */
export function unused({ now, usedAt, editing, unlocked, unsaved, busy }) {
  if (unlocked || unsaved || busy) return false;
  return now - usedAt >= (editing ? EDITING_MS : UNUSED_MS);
}

/**
 * The check main.js runs every CHECK_MS. `build` is the build this page runs,
 * `free()` the answer of unused(), `store` keeps { build, tries } across a
 * reload (`write` says whether it did).
 */
export function createUpdate({ fetch, build, free, store, reload }) {
  const mine = buildId(build);
  return async function check() {
    if (!free()) return false;
    const served = await fetch(FILE, { credentials: 'same-origin', cache: 'no-store' })
      .then((res) => (res.ok ? res.text() : ''))
      .then(buildIn)
      .catch(() => null);
    if (!served || served === mine || !free()) return false; // someone may have touched the screen meanwhile
    const before = store.read();
    const tries = before && before.build === served && Number.isInteger(before.tries) ? before.tries : 0;
    if (tries >= TRIES_MAX || !store.write({ build: served, tries: tries + 1 })) return false;
    reload();
    return true;
  };
}
