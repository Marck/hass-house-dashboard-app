// The week: Monday to Sunday from the calendars the household chose, each in
// its own colour. A private item (its title started with a lock in the
// calendar app) arrives without a title and shows as "private" with its times.
// Read-only: nothing here changes a calendar.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { act, cardHead, eyebrow, select, toggle, seg } from './parts.js';
import { CALENDAR_COLORS, calendarColor, wasteCalendar } from '../config.js';
import { householdGate, needsHousehold } from './tablet.js';

const DAY = 24 * 3600 * 1000;

/** The Monday of the week `offset` weeks from the current one, at 00:00 local time. */
export function weekStart(now, offset = 0) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * offset);
  return d;
}

const dayMonth = (lang, d) => new Intl.DateTimeFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'short' }).format(d);
/** A local date as YYYY-MM-DD, the form the backend takes a week in. */
export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Which of the seven days an event covers (an all-day end is exclusive, as in iCalendar). */
function daysOf(ev, monday) {
  const start = ev.allDay ? new Date(`${ev.start}T00:00:00`) : new Date(ev.start);
  let end = ev.allDay ? new Date(`${ev.end}T00:00:00`) : new Date(ev.end);
  if (!ev.allDay && end > start) end = new Date(end.getTime() - 1);
  const out = [];
  for (let i = 0; i < 7; i += 1) {
    const dayStart = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const dayEnd = new Date(dayStart.getTime() + DAY);
    if (ev.allDay ? start < dayEnd && end > dayStart : start < dayEnd && end >= dayStart) out.push(i);
  }
  return out;
}

function chip(c, ev, day, monday) {
  const { t, f } = c;
  const colour = calendarColor(c.cfg, ev.cal);
  const start = new Date(ev.start);
  const sameDay = !ev.allDay && ymd(start) === ymd(new Date(monday.getTime() + day * DAY));
  const when = ev.allDay ? t('cal.allDay') : sameDay ? f.time(start.getHours(), start.getMinutes()) : t('cal.continues');
  // The demo's titles are translation keys; a live title is the calendar's own text.
  const text = ev.title ? (c.d.live ? esc(ev.title) : t(ev.title)) : t('cal.untitled');
  const title = ev.private ? `${icon('lock')}<span>${t('cal.private')}</span>` : `<span>${text}</span>`;
  return `<li class="cal-ev cal-${colour}${ev.private ? ' is-private' : ''}"><small>${when}</small><b${ev.private || /\s/.test(text) ? '' : ' class="is-word"'}>${title}</b></li>`;
}

/**
 * The Week card. Without a chosen calendar it asks for one; live it is hidden only while Home Assistant
 * has no calendar to choose (it stays reachable while editing).
 */
export function weekCard(c) {
  const { s, d, cfg, t, f } = c;
  const chosen = (cfg.calendar && cfg.calendar.ids) || [];
  // A paired tablet sees calendar events only with its household window open (step 10).
  if (d.live && chosen.length && needsHousehold(s)) return householdGate(c, t('card.week'), 'calendar', 'card-week');
  if (!chosen.length && d.live && !s.edit && !(d.calendars || []).length) return '';
  const monday = weekStart(new Date(), s.calWeek || 0);
  const sunday = new Date(monday.getTime() + 6 * DAY);
  const week = d.week && d.week.week === ymd(monday) ? d.week : null;
  const events = week ? week.events.filter((ev) => chosen.includes(ev.cal)) : [];
  const today = ymd(new Date());
  const nav = `<span class="cal-nav">
    <button type="button" class="icon-btn is-small" aria-label="${t('cal.prev')}" ${act('cal-week', 'prev')}${(s.calWeek || 0) <= -1 ? ' disabled' : ''}>${icon('back')}</button>
    <button type="button" class="btn is-small" ${act('cal-week', 'today')}${(s.calWeek || 0) === 0 ? ' disabled' : ''}><span>${t('cal.thisWeek')}</span></button>
    <button type="button" class="icon-btn is-small" aria-label="${t('cal.next')}" ${act('cal-week', 'next')}${(s.calWeek || 0) >= 4 ? ' disabled' : ''}>${icon('chevron')}</button></span>`;
  const head = cardHead('calendar', t('card.week'), `<span class="week-ctl"><span${s.layout === 'phone' ? ' class="sr-only"' : ''}>${t('cal.range', { from: dayMonth(s.lang, monday), to: dayMonth(s.lang, sunday) })}</span>${nav}</span>`);
  if (!chosen.length) {
    return `<section class="card" id="card-week">${head}<p class="muted">${t('cal.none')}</p>
      <div class="btn-row"><button type="button" class="btn" ${act('settings', 'calendars')}>${icon('gear')}<span>${t('cal.choose')}</span></button></div></section>`;
  }
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(monday.getTime() + i * DAY);
    const mine = events.filter((ev) => daysOf(ev, monday).includes(i)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || Date.parse(a.start) - Date.parse(b.start));
    const list = mine.length ? `<ul class="cal-list">${mine.map((ev) => chip(c, ev, i, monday)).join('')}</ul>` : `<p class="muted cal-empty">${t('cal.free')}</p>`;
    return `<div class="cal-day${ymd(day) === today ? ' is-today' : ''}"><h3>${f.weekday(day.getDay())} <span>${day.getDate()}</span></h3>${list}</div>`;
  }).join('');
  const missing = week && week.unavailable && week.unavailable.length ? `<p class="menu-note is-warn">${t('cal.unavailable')}</p>` : '';
  const loading = !week ? `<p class="muted">${t('cal.loading')}</p>` : '';
  return `<section class="card" id="card-week">${head}${missing}${loading}<div class="cal-week${s.layout === 'phone' ? ' is-list' : ''}">${days}</div></section>`;
}

/** Settings, Calendars: which calendars the Week card shows, and each one's colour. */
export function calendarSettings(c) {
  const { d, cfg, t } = c;
  const list = d.calendars || [];
  const chosen = (cfg.calendar && cfg.calendar.ids) || [];
  const rows = list.map((cal) => {
    const name = cal.nameKey ? c.tx(cal.nameKey) : cal.name;
    const on = chosen.includes(cal.id);
    const colour = calendarColor(cfg, cal.id);
    const colours = on ? seg(t('cal.colourOf', { name }), CALENDAR_COLORS.map((col) => ({ label: `<i class="dot cal-dot cal-${col}"></i>${t(`cal.colour.${col}`)}`, on: col === colour, attrs: act('cal-color', cal.id, col) })), 'seg-wrap') : '';
    return `<li class="tile ed-row ed-wrap"><span class="ic-box"><i class="dot cal-dot cal-${colour}"></i></span><span class="ed-name"><b>${esc(name)}</b></span>
      ${toggle({ on, label: t('cal.showOf', { name }), action: 'cal-toggle', arg: cal.id })}${colours}</li>`;
  }).join('');
  const none = list.length ? '' : `<p class="muted">${t('cal.noneInHa')}</p>`;
  return `<section id="set-calendars">${eyebrow(t('settings.calendars'))}<p class="muted">${t('settings.calendars.hint')}</p><ul class="ed-list">${rows}</ul>${none}</section>`;
}

/** What the evening card says: the waste that is collected and the parcels on their way. Nothing when there is neither. */
export function eveningSettings(c) {
  const { d, cfg, t } = c;
  const list = d.calendars || [];
  // Which one says when waste is collected, for the evening card of every device.
  const waste = cfg.calendar && 'waste' in cfg.calendar ? cfg.calendar.waste : 'auto';
  const named = (id) => { const cal = list.find((x) => x.id === id); return cal ? esc(cal.nameKey ? c.tx(cal.nameKey) : cal.name) : ''; };
  const found = named(wasteCalendar('auto', list));
  const options = [{ value: 'auto', label: found ? t('settings.waste.auto', { name: found }) : t('settings.waste.autoNone'), selected: waste === 'auto' }, { value: '', label: t('settings.waste.none'), selected: waste === null },
    ...list.map((cal) => ({ value: cal.id, label: named(cal.id), selected: waste === cal.id }))];
  const parcels = d.parcels && d.parcels.known ? `<div class="tile ed-row"><span class="ic-box">${icon('box')}</span><span class="ed-name"><b>${t('settings.parcels')}</b><small>${t('settings.parcels.hint')}</small></span>${toggle({ on: cfg.parcels !== false, label: t('settings.parcels'), action: 'parcels-toggle' })}</div>` : '';
  const bins = list.length ? `<div class="tile ed-row ed-wrap"><span class="ic-box">${icon('trash')}</span><span class="ed-name"><b>${t('settings.waste')}</b><small>${t('settings.waste.hint')}</small></span>${select({ label: t('settings.waste'), input: 'waste-calendar', options })}</div>` : '';
  return bins || parcels ? `<section id="set-evening">${eyebrow(t('settings.evening'))}${bins}${parcels}</section>` : '';
}
