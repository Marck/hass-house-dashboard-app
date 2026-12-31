// Kitchen timers: the chip on the start screen, the sheet to start one, and what the screen says when one is ready.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { leftText, MAX_TIMERS, NAME_MAX, TIMER_MINUTES } from '../timers.js';
import { act, eyebrow, sheet } from './parts.js';

const clock = (f, ms) => {
  const at = new Date(ms);
  return f.time(at.getHours(), at.getMinutes());
};
const nameOf = ({ t }, x) => (x.name ? esc(x.name) : t('timer.of', { n: x.min }));
/** The time left; the page counts it down every second without drawing anything else (main.js). */
export const timeLeft = (x) => `<b class="timer-left" data-timer="${x.id}">${leftText(x.end)}</b>`;

/** On the start screen: what runs, or the way to start one. */
export function timerChips(c) {
  const [first, second, ...more] = [...c.s.timers].sort((a, b) => a.end - b.end);
  const chip = (body, on) => `<button type="button" class="chip chip-btn${on ? ' is-teal' : ''}" ${act('timer')}>${icon('clock')}<span>${body}</span></button>`;
  if (!first) return chip(c.t('timer.open'), false);
  return chip([first, second].filter(Boolean).map((x) => `${x.name ? `${esc(x.name)} ` : ''}${timeLeft(x)}`).join(' · ') + (more.length ? ` +${more.length}` : ''), true);
}

export function timerSheet(c) {
  const { s, t, f } = c;
  const rows = [...s.timers].sort((a, b) => a.end - b.end).map((x) => `<li class="tile ed-row timer-row"><span class="ed-name"><b>${nameOf(c, x)}</b><small>${t('timer.until', { at: clock(f, x.end) })}</small></span>${timeLeft(x)}
    <span class="btn-row"><button type="button" class="btn" aria-label="${t('timer.moreFor', { n: 1, name: nameOf(c, x) })}" ${act('timer-more', `${x.id}:1`)}>${t('timer.more', { n: 1 })}</button>
      <button type="button" class="btn" aria-label="${t('timer.stopFor', { name: nameOf(c, x) })}" ${act('timer-stop', x.id)}>${t('timer.stop')}</button></span></li>`).join('');
  const head = `<div><h2 id="sheet-title">${t('timer.title')}</h2><p class="lead">${t('timer.lead')}</p></div>`;
  const fresh = s.timers.length >= MAX_TIMERS ? `<p class="menu-note">${t('timer.full', { n: MAX_TIMERS })}</p>`
    : `<label class="field"><span>${t('timer.name')}</span><input class="input" maxlength="${NAME_MAX}" value="${esc(s.timerForm.name)}" data-input="timer-name" data-fid="timer-name" autocomplete="off"></label>
      <div class="timer-grid">${TIMER_MINUTES.map((n) => `<button type="button" class="btn" ${act('timer-add', n)}>${t('timer.min', { n })}</button>`).join('')}</div>`;
  return sheet(c, head, `${rows ? `<section>${eyebrow(t('timer.running'))}<ul class="ed-list">${rows}</ul></section>` : ''}
    <section>${eyebrow(t('timer.new'))}${fresh}<p class="menu-note">${t(s.staysOn ? 'timer.staysOn' : 'timer.keepOn')}</p></section>`);
}

/** Over everything else when a timer is ready. `list`: what is ready, the first one first. */
export function readyScreen(c, list) {
  const { t, f } = c;
  const [first] = list;
  const one = list.length === 1;
  return `<div class="ring-in"><p class="ring-title ring-ready">${icon('clock')}<b id="ring-title">${list.map((x) => t('timer.ready', { name: nameOf(c, x) })).join('<br>')}</b><span>${clock(f, first.end)}</span></p>
    <div class="btn-row ring-go">${one ? `<button type="button" class="btn" ${act('timer-more', `${first.id}:5`)}>${t('timer.more', { n: 5 })}</button>` : ''}
      <button type="button" class="btn btn-solid ring-close" data-action="timer-ok">${icon('check')}<span>${t('timer.ok')}</span></button></div></div>`;
}
