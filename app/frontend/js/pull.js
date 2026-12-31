// Pulling a sheet down to close it, as its handle suggests (plan 2.15). The
// decision is pure so it can be tested; main.js follows the finger or mouse.

/** Below this distance a movement is a tap, not a pull. */
export const PULL_START_PX = 8;
const FLICK_PX_PER_MS = 0.6;
const FLICK_MIN_PX = 30;

/**
 * Whether a released pull closes the sheet: far enough (a quarter of its
 * height, at most 140 px) or a quick flick. Anything else springs back.
 * dy: pixels pulled down, ms: how long the last part of the pull took,
 * moved: pixels in that last part, height: the sheet's height.
 */
export function pullCloses({ dy, ms, moved, height }) {
  if (!(dy > 0)) return false;
  if (dy >= Math.min(140, height / 4)) return true;
  return dy >= FLICK_MIN_PX && ms > 0 && moved / ms >= FLICK_PX_PER_MS;
}

/** How long after the last scroll a live update waits before it renders. */
export const QUIET_MS = 400;
/** A field left focused this long without typing no longer holds live updates back. */
export const EDIT_MAX_MS = 5 * 60_000;
/** How often a held-back update looks again while a field has the focus. */
export const EDIT_POLL_MS = 1000;
const NOT_FIELDS = ['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color', 'hidden', 'image'];

/**
 * Whether a render would undo what is being done in this element: a text
 * field keeps its typing until it loses the focus, and a select's open picker
 * closes when it is replaced.
 */
export function isField(el) {
  if (!el || !el.tagName) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return Boolean(el.isContentEditable);
  return !NOT_FIELDS.includes(String(el.type || 'text').toLowerCase());
}

/**
 * Milliseconds a background render waits, 0 for now. Replacing the page under
 * a finger or a momentum scroll stops the scroll on iOS, so it waits while the
 * screen is touched and until scrolling has been still for QUIET_MS. It also
 * waits while a field has the focus (`editedAt`: when it got the focus or was
 * last typed in, 0 when no field has it), for at most EDIT_MAX_MS of no typing,
 * so a field left open on a shared screen cannot stop it showing the house.
 * A press (`pressing`, finger or mouse button down) counts like a touch, and
 * the click that follows its release (`releasedAt`) lands before any render,
 * so a tap never hits a control that is being redrawn.
 */
export function quietIn({ now, touching, pressing = false, scrolledAt, releasedAt = 0, editedAt = 0 }) {
  if (touching || pressing) return QUIET_MS;
  if (editedAt && now - editedAt < EDIT_MAX_MS) return EDIT_POLL_MS;
  const left = Math.max(scrolledAt, releasedAt) + QUIET_MS - now;
  return left > 0 ? left : 0;
}

/** How far the sheet follows: one to one down, not at all up. */
export const pullOffset = (dy) => (dy > 0 ? dy : 0);
