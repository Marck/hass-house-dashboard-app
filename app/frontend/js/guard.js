// Protection for a lost or stolen paired device (a shared screen). A paired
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

/**
 * What a 401 from /api/me means for this browser: a paired device wipes what
 * it kept and reloads (to the pairing screen), a person who was signed in
 * reloads (to sign in again); either way nothing received stays in memory or
 * on screen. A browser that was never signed in stays as it is.
 */
export function afterUnauthorized({ paired, signedIn }) {
  if (paired === true) return 'wipe';
  return signedIn ? 'reload' : 'stay';
}

/**
 * The live stream is the first to notice a removed tablet or an ended session:
 * the backend closes it, and the browser's reconnect is refused. EventSource
 * reports no status; a refusal closes it for good (CLOSED), while a network
 * drop only reconnects. On CLOSED the session is checked at once (`gone`,
 * which wipes on a 401 and does nothing on a network error or a 5xx), and the
 * stream is opened again later (`retry`).
 */
export function guardStream(source, closedState, { gone, retry, always = () => {} }) {
  source.addEventListener('error', () => {
    if (source.readyState === closedState) {
      gone();
      retry();
    }
    always();
  });
}
