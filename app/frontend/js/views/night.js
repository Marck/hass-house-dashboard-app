// The night screen: black, the time, and the little one wants to know in the dark. A tap anywhere brings the dashboard back.
import { esc } from '../util.js';
import { insideTemp, firstAppointment, dayAhead, drift } from '../night.js';
import { rainAhead, comingHours } from '../weather.js';
import { weatherText } from './parts.js';
import { rainText } from './weather.js';
import { ymd } from './calendar.js';
import { timeLeft } from './timer.js';

export function nightScreen(c, now = Date.now()) {
  const { s, d, cfg, t, tx, f } = c;
  const at = new Date(now);
  const inside = insideTemp(d.rooms);
  const outside = weatherText(c);
  const rain = rainAhead(comingHours(d.forecast, now), now, d.forecast && d.forecast.rainUnit);
  const facts = [
    inside === null ? '' : t('night.inside', { temp: f.temp(inside, 0) }),
    outside ? `${t('night.outside')} ${outside}` : '',
  ].filter(Boolean).join(' · ');
  const day = dayAhead(now);
  const first = firstAppointment(d.nightEvents, (cfg.calendar && cfg.calendar.ids) || [], now);
  const when = day.toDateString() === at.toDateString() ? 'today' : 'tomorrow';
  const start = first && new Date(first.at);
  const waste = cfg.calendar && cfg.calendar.waste === null ? [] : (d.waste || []).filter((w) => w.date === ymd(day)).map((w) => (w.titleKey ? tx(w.titleKey) : w.title));
  const lines = [
    ...[...s.timers].sort((a, b) => a.end - b.end).map((x) => `${x.name ? esc(x.name) : t('timer.title')} ${timeLeft(x)}`),
    rain && rain.kind !== 'dry' ? rainText(c, now) : '',
    first ? `${t(`night.${when}`)} <b>${f.time(start.getHours(), start.getMinutes())}</b> ${first.title ? esc(first.title) : t('cal.private')}` : '',
    waste.length ? t(`tonight.waste.${when}`, { what: waste.join(', ') }) : '',
  ].filter(Boolean);
  const [x, y] = drift(now);
  return `<button type="button" class="night-in" data-style="transform:translate(${x}px,${y}px)">
    <span class="night-clock">${f.time(at.getHours(), at.getMinutes())}</span>
    <span class="night-date">${f.weekdayLong(at.getDay())} ${f.date(at)}</span>
    ${facts ? `<span class="night-facts">${facts}</span>` : ''}
    ${lines.map((line) => `<span class="night-line">${line}</span>`).join('')}<span class="sr-only">${t('night.wake')}</span></button>`;
}
