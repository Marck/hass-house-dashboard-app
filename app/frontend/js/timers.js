// Kitchen timers of this device, kept as the time they end, so a reload changes nothing. No DOM, so the rules are tested in Node.
import { nameText } from './util.js';

export const TIMER_MINUTES = [1, 3, 5, 10, 15, 20, 30, 45, 60];
export const MAX_TIMERS = 6;
export const NAME_MAX = 24;
/** How long a finished timer sounds. The screen keeps saying it until somebody taps. */
export const CHIME_MS = 60_000;
// A page that was closed still tells what was ready in the last hour; older than that nobody needs it.
const LATE_MS = 60 * 60_000;
const LONGEST_MS = 24 * 60 * 60_000;

/** What this device stored, without what is broken or long over. */
export function cleanTimers(raw, now = Date.now()) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter((x) => {
    const good = x && Number.isInteger(x.id) && !seen.has(x.id) && Number.isInteger(x.min) && x.min > 0
      && Number.isFinite(x.end) && x.end > now - LATE_MS && x.end < now + LONGEST_MS;
    if (good) seen.add(x.id);
    return good;
  }).slice(0, MAX_TIMERS).map(({ id, end, min, name }) => ({ id, end, min, name: (nameText(name) || '').slice(0, NAME_MAX) }));
}

export function addTimer(list, min, name, now = Date.now()) {
  if (list.length >= MAX_TIMERS || !Number.isInteger(min) || min < 1) return list;
  return [...list, { id: 1 + Math.max(0, ...list.map((x) => x.id)), end: now + min * 60_000, min, name: (nameText(name) || '').trim().slice(0, NAME_MAX) }];
}

export const stopTimer = (list, id) => list.filter((x) => x.id !== id);

/** Some minutes more: from the end of one that runs, from now for one that is ready. */
export const moreTime = (list, id, min, now = Date.now()) => list.map((x) => (x.id === id ? { ...x, end: Math.max(x.end, now) + min * 60_000 } : x));

/** What is ready, the first one first. */
export const ready = (list, now = Date.now()) => list.filter((x) => x.end <= now).sort((a, b) => a.end - b.end);

/** 4:05, and 1:04:05 from an hour on. The last second still says 0:01. */
export function leftText(end, now = Date.now()) {
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  const two = (n) => String(n).padStart(2, '0');
  const [h, m, sec] = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60];
  return h ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}
