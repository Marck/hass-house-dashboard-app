// The night screen: dark, with the clock and the little one wants to know in the dark. When it comes and goes, and
// what it says. No DOM, so the rules are tested in Node.
import { BACK_MS } from './start.js';

export const NIGHT_CHOICES = ['off', 'night', 'always'];
export const DARK_HOURS = { from: 22, to: 7 };
const DAY_MS = 86_400_000;

/** This device's choice; without one a paired device has it at night, and somebody's own phone does not. `paired` counts until the backend says who this is. */
export const nightChoice = (s) => (NIGHT_CHOICES.includes(s.night) ? s.night : (s.me ? s.me.kind === 'device' : s.paired) ? 'night' : 'off');

/** What shows also at night. Not a sensor that only says "unsafe": a valve or a door reports that for weeks. */
const DANGERS = ['smoke', 'carbon_monoxide', 'gas', 'moisture'];
export const danger = (items) => items.some((item) => item.kind === 'alarm' && DANGERS.includes(item.cls) && !item.quiet);
export const isNight = (at) => at.getHours() >= DARK_HOURS.from || at.getHours() < DARK_HOURS.to;

/** Whether the night screen shows now: nobody touched the device for ten minutes, and there is no danger to see. */
export function rests(s, { usedAt, alarm = false, now = Date.now() }) {
  const choice = nightChoice(s);
  if (choice === 'off' || s.onboard || alarm) return false;
  return (choice === 'always' || isNight(new Date(now))) && now - usedAt >= BACK_MS;
}

/** The middle temperature of the rooms inside: one sensor in a freezer or in the sun does not count for all. */
export function insideTemp(rooms) {
  const all = Object.values(rooms || {}).filter((room) => !room.outdoor && Number.isFinite(room.temp)).map((room) => room.temp).sort((a, b) => a - b);
  if (!all.length) return null;
  const half = Math.floor(all.length / 2);
  return all.length % 2 ? all[half] : (all[half - 1] + all[half]) / 2;
}

/** The day whose first appointment counts: tomorrow from six in the evening, else today. */
export function dayAhead(now) {
  const at = new Date(now);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + (at.getHours() >= 18 ? 1 : 0));
}

/** The first appointment with a time on that day that is not over: { at, title } (title null for a private one), or null. */
export function firstAppointment(events, chosen, now) {
  const start = dayAhead(now).getTime();
  const list = (events || []).filter((ev) => !ev.allDay && chosen.includes(ev.cal)).map((ev) => ({ at: Date.parse(ev.start), title: ev.private ? null : ev.title }))
    .filter((ev) => ev.at >= Math.max(start, now) && ev.at < start + DAY_MS);
  return list.sort((a, b) => a.at - b.at)[0] || null;
}

/** Where the clock stands: a little further each minute, so it never burns in. In pixels, at most 24 from the middle. */
export function drift(now) {
  const minute = Math.floor(now / 60_000);
  return [((minute * 7) % 49) - 24, ((minute * 11) % 49) - 24];
}
