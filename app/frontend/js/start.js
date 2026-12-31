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
