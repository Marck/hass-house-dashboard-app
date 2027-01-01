// away.html: what shows instead of the browser's error page while the server is away (sw.js). It looks every few seconds
// whether the server is back, and then loads the dashboard. Standalone: it loads nothing else and knows nothing of the house.

export const TEXT = {
  en: { title: 'The dashboard cannot be reached', since: 'Since {time}. It goes on by itself once the server is back.', offline: 'This device has no network. It goes on by itself once it does.', again: 'Try again' },
  nl: { title: 'Het dashboard is niet bereikbaar', since: 'Sinds {time}. Zodra de server terug is, gaat het vanzelf verder.', offline: 'Dit apparaat heeft geen netwerk. Zodra dat er weer is, gaat het vanzelf verder.', again: 'Opnieuw proberen' },
};
const KEY = 'hhd.away'; // { since, tries }, for this tab; the dashboard removes it once it is there (main.js)
const LOOK_MS = 5_000;

const two = (n) => String(n).padStart(2, '0');
export const clock = (at) => `${two(at.getHours())}:${two(at.getMinutes())}`;

/** How long this page stays before it loads the dashboard again: longer each time that only led back here. */
export const stay = (tries) => Math.min(60_000, tries * 10_000);

/** What was noted in this tab, or a new note when there is none that makes sense. */
export function noteOf(text, now = Date.now()) {
  let note = null;
  try { note = JSON.parse(text); } catch (err) { /* not ours */ }
  const sound = note && Number.isInteger(note.tries) && note.tries >= 0 && Number.isFinite(note.since) && note.since <= now;
  return sound ? { since: note.since, tries: note.tries } : { since: now, tries: 0 };
}

/** The language chosen on this device (the dashboard's preferences), else the browser's. */
export function langOf(prefs, browser) {
  let chosen = null;
  try { chosen = JSON.parse(prefs).lang; } catch (err) { /* nothing chosen here */ }
  return Object.keys(TEXT).includes(chosen) ? chosen : /^nl\b/i.test(browser || '') ? 'nl' : 'en';
}

function start() {
  const read = (storage, key) => { try { return storage().getItem(key); } catch (err) { return null; } };
  const note = noteOf(read(() => window.sessionStorage, KEY));
  const keep = () => { try { window.sessionStorage.setItem(KEY, JSON.stringify(note)); } catch (err) { /* then it just starts again */ } };
  const lang = langOf(read(() => window.localStorage, 'hhd.prefs'), navigator.language);
  const text = TEXT[lang];
  const at = (id) => document.getElementById(id);
  document.documentElement.lang = lang;
  at('title').textContent = text.title;
  at('again').textContent = text.again;
  const draw = () => {
    at('clock').textContent = clock(new Date());
    const line = navigator.onLine === false ? text.offline : text.since.replace('{time}', clock(new Date(note.since)));
    if (at('since').textContent !== line) at('since').textContent = line; // read aloud only when it changes
  };
  const opened = Date.now();
  const load = (byItself) => {
    if (byItself) note.tries += 1;
    keep();
    window.location.reload();
  };
  const look = () => window.fetch('/healthz', { cache: 'no-store', credentials: 'omit' })
    .then((res) => { if (res.ok && Date.now() - opened >= stay(note.tries)) load(true); })
    .catch(() => {});
  keep();
  draw();
  window.setInterval(draw, 1_000);
  window.setInterval(look, LOOK_MS);
  window.addEventListener('online', look);
  at('again').addEventListener('click', () => load(false));
}

if (typeof document !== 'undefined') start();
