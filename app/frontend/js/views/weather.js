// The weather ahead on the home screen: the rain in one line, the next hours and the coming days.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { comingDays, comingHours, HOURS_SHOWN, isWet, rainAhead, WEATHER_ICON } from '../weather.js';
import { cardHead, canEditConfig } from './parts.js';

/** When it starts or stops raining, in words. */
export function rainText({ d, t, f }, now = Date.now()) {
  const rain = rainAhead(comingHours(d.forecast, now), now, d.forecast && d.forecast.rainUnit);
  if (!rain) return '';
  if (rain.kind === 'dry') return t('weather.dry');
  const at = new Date(rain.at || now);
  return t(`weather.${rain.snow ? 'snow' : 'rain'}.${rain.kind}`, { at: f.time(at.getHours(), at.getMinutes()) });
}

export function weatherCard(c) {
  const { s, d, t, f } = c;
  const now = Date.now();
  const w = d.forecast;
  const hours = comingHours(w, now).slice(0, HOURS_SHOWN);
  const days = comingDays(w, now);
  if (!hours.length && !days.length) {
    return s.edit && canEditConfig(s) ? `<section class="card mini">${cardHead('cloud', t('weather.title'))}<p class="muted">${t('weather.none')}</p></section>` : '';
  }
  const picture = (x) => (x.condition ? `${icon(WEATHER_ICON[x.condition], `wx-${WEATHER_ICON[x.condition]}`)}<span class="sr-only">${t(`weather.${x.condition}`)}</span>` : '<span></span>');
  const degrees = (v) => (v === null || v === undefined ? '-' : f.temp(v, 0));
  // Rain only where it falls, as an amount or else as a chance.
  const rain = (x) => `<small class="wx-wet">${!isWet(x, w.rainUnit) ? '' : Number.isFinite(x.rain) ? f.unit(x.rain, w.rainUnit, x.rain < 10 ? 1 : 0) : Number.isFinite(x.chance) ? f.pct(x.chance) : ''}</small>`;
  const hour = (x) => {
    const at = new Date(x.at);
    return `<li><small>${f.time(at.getHours(), at.getMinutes())}</small>${picture(x)}<b>${degrees(x.temp)}</b>${rain(x)}</li>`;
  };
  const day = (x) => {
    const name = f.weekday(new Date(x.at).getDay());
    return `<li><small>${name}</small>${picture(x)}<b><span class="sr-only">${t('weather.high')}</span>${degrees(x.high)}</b>${x.low === null ? '' : `<span class="wx-low"><span class="sr-only">${t('weather.low')}</span>${degrees(x.low)}</span>`}${rain(x)}</li>`;
  };
  // Six in a row: two rows on a phone, one on a wide card.
  const hourly = [hours.slice(0, HOURS_SHOWN / 2), hours.slice(HOURS_SHOWN / 2)].filter((part) => part.length).map((part) => `<ol>${part.map(hour).join('')}</ol>`).join('');
  const line = rainText(c, now);
  return `<section class="card mini" id="card-weather">${cardHead('cloud', t('weather.title'))}
    ${line ? `<p class="note-line wx-line">${icon('drop')}<span>${line}</span></p>` : ''}
    ${hourly ? `<div class="wx-hours" role="group" aria-label="${t('weather.hours')}">${hourly}</div>` : ''}
    ${days.length ? `<div class="wx-hours wx-days" role="group" aria-label="${t('weather.days')}"><ol>${days.map(day).join('')}</ol></div>` : ''}
    ${w.by ? `<p class="wx-by">${esc(w.by)}</p>` : ''}</section>`;
}
