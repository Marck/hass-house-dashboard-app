// What the dashboard does with the server's first answer (/api/info). A live
// house never shows the demo's invented one: only a server that says it is a
// demo, or none at all (the files alone), gives the demo.

/**
 * 'live', 'demo', 'signin' (the session is gone) or 'again' (no answer to go by: wait and ask again).
 * `files` says whether the page's own files are there: a proxy that has just started answers 404 to everything.
 */
export function startWith(status, info, files = false) {
  if (status === 404) return files ? 'demo' : 'again';
  if (status === 401) return 'signin';
  if (status !== 200 || !info) return 'again';
  return ['live', 'demo'].includes(info.mode) ? info.mode : 'again';
}

/** Where a page whose session is gone goes: the sign-in page, or nowhere (null) when somebody is signed in after all, or when that is not known (undefined). */
export const signInPage = (me) => (me === undefined || (me && me.signedIn) ? null : '/welcome.html');

/** The screens a device can start with, and after how long without a touch it goes back there. */
export const START_VIEWS = ['home', 'energy', 'network'];
/** How large the text is on this device: the factors are in tokens.css, boot.js sets them before the first paint. */
export const TYPE_SIZES = ['normal', 'large', 'largest'];
export const BACK_MS = 10 * 60_000;
/** A paired device goes back unless it was told not to; somebody's own phone only when it was told to. */
export const goesBack = (s) => (typeof s.back === 'boolean' ? s.back : Boolean(s.me && s.me.kind === 'device'));
/** Whether this device rings aloud when somebody is at the door; null follows the kind of device: a phone has its own notification. */
export const ringsAloud = (s) => (typeof s.ringSound === 'boolean' ? s.ringSound : Boolean(s.me && s.me.kind === 'device'));
/** Whether it is time: once per touch, and never in the first-run setup, where somebody is halfway. */
export const timeToGoBack = (s, { usedAt, backAt = 0, now = Date.now() }) => goesBack(s) && !s.onboard && backAt < usedAt && now - usedAt >= BACK_MS;
