// Person sessions: made at sign-in, renewed by use, ended after `idleMs`
// without use and `maxMs` after sign-in, whichever comes first. Only a hash of
// the session id is stored. The list lives in a JSON file, replaced atomically,
// so a restart keeps people signed in. An unreadable file means nobody is
// signed in. A session may hold the identity provider's refresh token, sealed
// by auth.js (never in the view), for the 15-minute identity check.
import { createHash, randomBytes } from 'node:crypto';

const hash = (id) => createHash('sha256').update(id).digest('base64url');
const DAY = 24 * 3600 * 1000;
/** What gives lasting access (rights, PINs, a new device, commands back on) asks for a sign-in no longer ago than this. */
export const RECENT_SIGN_IN_MS = 10 * 60_000;
export const signedInRecently = (who, now) => Boolean(who) && who.kind === 'person' && Number.isFinite(who.signedIn) && now - who.signedIn <= RECENT_SIGN_IN_MS;
/** A person in the log: the same one every time, without saying who. */
export const opaqueSub = (sub) => createHash('sha256').update(String(sub)).digest('hex').slice(0, 8);
export const SESSION_IDLE_DAYS = 7;
export const SESSION_MAX_DAYS = 30;
// Writing on every request would wear the volume; an hour is precise enough
// for a lifetime counted in days.
const TOUCH_EVERY = 3600 * 1000;

const valid = (s) => s && typeof s.idHash === 'string' && typeof s.sub === 'string'
  && Number.isFinite(s.signedIn) && Number.isFinite(s.lastSeen) && Number.isFinite(s.expires);

export function createSessions({ store, idleMs = SESSION_IDLE_DAYS * DAY, maxMs = SESSION_MAX_DAYS * DAY, now = Date.now }) {
  const loaded = store.read();
  let sessions = Array.isArray(loaded && loaded.sessions) ? loaded.sessions.filter(valid) : [];
  const save = () => store.write({ version: 1, sessions });
  const live = () => {
    const before = sessions.length;
    sessions = sessions.filter((s) => s.expires > now());
    if (sessions.length !== before) save();
  };
  const until = (s) => Math.min(now() + idleMs, s.signedIn + maxMs);
  const view = (s) => ({ sub: s.sub, name: s.name, kind: 'person', signedIn: s.signedIn, expires: s.expires, key: s.idHash });

  return {
    /** A new session. The id is returned once, for the cookie, and never stored. `refresh`: a sealed refresh token. */
    add(sub, name, refresh = null) {
      live();
      const id = randomBytes(32).toString('base64url');
      const t = now();
      const session = { idHash: hash(id), sub, name, signedIn: t, lastSeen: t, expires: 0, ...(refresh ? { refresh } : {}) };
      session.expires = until(session);
      sessions.push(session);
      save();
      return { id, session: view(session) };
    },
    /**
     * The session for an id, or null. A use extends it up to the absolute
     * limit; `touched` says whether it moved. `touch` false only looks.
     */
    check(id, touch = true) {
      if (!id) return null;
      const h = hash(id);
      const session = sessions.find((s) => s.idHash === h);
      if (!session || session.expires <= now()) return null;
      let touched = false;
      if (touch && now() - session.lastSeen >= TOUCH_EVERY) {
        session.lastSeen = now();
        session.expires = until(session);
        save();
        touched = true;
      }
      return { session: view(session), touched };
    },
    remove(id) {
      if (!id) return false;
      const h = hash(id);
      const before = sessions.length;
      sessions = sessions.filter((s) => s.idHash !== h);
      if (sessions.length === before) return false;
      save();
      return true;
    },
    /** Every live session for the identity check: its key, person and sealed refresh token (null without one). */
    forCheck() {
      live();
      return sessions.map((s) => ({ key: s.idHash, sub: s.sub, refresh: typeof s.refresh === 'string' ? s.refresh : null }));
    },
    /** Keeps the refresh token a refresh returned (the provider may rotate it). */
    setRefresh(key, refresh) {
      const session = sessions.find((s) => s.idHash === key);
      if (!session || session.refresh === refresh) return;
      session.refresh = refresh;
      save();
    },
    /** Ends one session by its key (the identity check). */
    end(key) {
      const before = sessions.length;
      sessions = sessions.filter((s) => s.idHash !== key);
      if (sessions.length !== before) save();
      return sessions.length !== before;
    },
    /** Ends every session of one person ("sign out everywhere"). Returns how many ended. */
    removeAll(sub) {
      const before = sessions.length;
      sessions = sessions.filter((s) => s.sub !== sub);
      const ended = before - sessions.length;
      if (ended) save();
      return ended;
    },
    count() {
      live();
      return sessions.length;
    },
    idleMs,
    maxMs,
  };
}
