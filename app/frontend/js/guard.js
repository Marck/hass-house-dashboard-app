// Protection for a lost or stolen paired device (a wall tablet). A paired
// device keeps no household data at rest, and wipes what it does keep
// (preferences, child lock, setup state) once it has not reached its backend
// for WIPE_AFTER_MS, or the backend says its session is gone. The backend ends
// an unused device session after the same time.

/** A paired device out of touch this long starts clean. */
export const WIPE_AFTER_MS = 3 * 24 * 3600 * 1000;

/**
 * Whether this browser must wipe its dashboard data now. `paired` and
 * `contact` are what it stored (anything else counts as unknown, and an
 * unknown or future contact time on a paired device means wipe).
 */
export function mustWipe(paired, contact, now = Date.now()) {
  if (paired !== true) return false;
  const at = Number(contact);
  return !Number.isFinite(at) || at > now || now - at >= WIPE_AFTER_MS;
}
