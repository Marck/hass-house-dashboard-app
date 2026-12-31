// Calendars, read-only: one week of events from the calendars the household
// chose, through Home Assistant (its CalDAV integration for iCloud). Home
// Assistant keeps the calendar credentials; this module only reads, with a
// GET to Home Assistant's own calendar API for a calendar id it knows. The
// browser gets each event's calendar, start, end and title, never its notes,
// location or attendees. An item whose title starts with a lock (🔒) is
// private: the browser gets "private" and the times, never its title.

import { readLimited } from './limited.js';

const CAL_ID = /^calendar\.[a-z0-9_]{1,80}$/;
export const CALENDAR_MAX = 10;
export const CALENDAR_MAX_BYTES = 2_000_000; // one calendar's week
// Each miss is one query to the calendar's server (iCloud): a good answer is
// kept 4 minutes and shared by every device, which checks each minute, so a
// change shows within 5 minutes. A failure is asked again after a minute at
// the earliest, and devices asking at once share one query.
export const CACHE_MS = 4 * 60_000;
export const RETRY_MS = 60_000;
const FETCH_MS = 10_000;
const DAY = 24 * 3600 * 1000;
// Weeks a browser may ask for, counted from the current week.
const WEEKS_BACK = 1;
const WEEKS_AHEAD = 4;
// The widest gap between two time zones.
const ZONE_MS = 14 * 3600 * 1000;

/** True for an event title marked private in the calendar app. */
export function isPrivate(title) {
  return typeof title === 'string' && /^\s*\u{1F512}/u.test(title);
}

const WASTE = /afval|waste|garbage|trash|rubbish|recycl/;
/**
 * The calendar that says when waste is collected: the one the household chose, none (null), or without
 * a choice the first whose id says so. The page finds the same one (wasteCalendar in config.js).
 */
export function wasteCalendar(choice, list) {
  if (choice === null) return null;
  const hit = list.find((cal) => (choice && choice !== 'auto' ? cal.id === choice : WASTE.test(cal.id)));
  return hit ? hit.id : null;
}

/** The Monday of the week containing `day` (local time), as a date at 00:00. */
export function mondayOf(day) {
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/**
 * The week a request asks for: a Monday as YYYY-MM-DD, within the weeks a
 * browser may see. The browser counts weeks in its own time zone, which may
 * differ from the server's by up to 14 hours. Returns the Monday as a Date, or null.
 */
export function parseWeek(text, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3]) || d.getDay() !== 1) return null;
  const within = (ref) => {
    const weeks = Math.round((d - mondayOf(ref)) / (7 * DAY));
    return weeks >= -WEEKS_BACK && weeks <= WEEKS_AHEAD;
  };
  return [-ZONE_MS, 0, ZONE_MS].some((shift) => within(new Date(now.getTime() + shift))) ? d : null;
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** One event as the browser gets it, or null when Home Assistant sent something unusable. */
export function shapeEvent(calendarId, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const time = (v) => (v && typeof v === 'object' ? v.dateTime || v.date : v);
  const start = time(raw.start);
  const end = time(raw.end);
  if (typeof start !== 'string' || typeof end !== 'string' || Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) return null;
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(start);
  const priv = isPrivate(raw.summary);
  const title = priv ? null : String(raw.summary || '').trim().slice(0, 200);
  return { cal: calendarId, start, end, allDay, private: priv, title };
}

/**
 * Reads events through Home Assistant's REST calendar API. `base` and
 * `token()` are Home Assistant's address and the dashboard's token.
 */
export function createCalendars({ base, token, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  const root = base.endsWith('/') ? base.slice(0, -1) : base;
  const cache = new Map(); // `${id}|${week}` -> { at, ms, events } (events null: it failed)
  const asking = new Map(); // `${id}|${week}` -> the query in progress

  async function load(id, monday) {
    // A day either side: the server's time zone need not be the household's;
    // the browser places each event on its own days.
    const start = new Date(monday.getTime() - DAY);
    const end = new Date(monday.getTime() + 8 * DAY);
    const url = `${root}/api/calendars/${id}?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_MS);
    try {
      const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token()}` }, redirect: 'error', signal: ctl.signal });
      if (!res.ok) return null;
      const raw = await readLimited(res, CALENDAR_MAX_BYTES);
      const body = raw && JSON.parse(raw.toString('utf8'));
      return Array.isArray(body) ? body.map((e) => shapeEvent(id, e)).filter(Boolean) : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      ctl.abort(); // whatever was not read
    }
  }

  return {
    /**
     * Events of one week for the given calendar ids. `known` is the set of
     * calendar ids Home Assistant has; anything else is never requested.
     * Returns { week, events, unavailable }.
     */
    async week(ids, monday, known) {
      const wanted = [...new Set(ids)].filter((id) => CAL_ID.test(id) && known.has(id)).slice(0, CALENDAR_MAX);
      const key = iso(monday);
      for (const [k, hit] of cache) if (now() - hit.at >= hit.ms) cache.delete(k);
      const lists = await Promise.all(wanted.map((id) => {
        const k = `${id}|${key}`;
        const hit = cache.get(k);
        if (hit) return hit.events;
        if (!asking.has(k)) {
          asking.set(k, load(id, monday).then((list) => {
            cache.set(k, { at: now(), ms: list ? CACHE_MS : RETRY_MS, events: list });
            asking.delete(k);
            return list;
          }));
        }
        return asking.get(k);
      }));
      const events = [];
      const unavailable = [];
      lists.forEach((list, i) => (list ? events.push(...list) : unavailable.push(wanted[i])));
      events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      return { week: key, events, unavailable };
    },
  };
}
