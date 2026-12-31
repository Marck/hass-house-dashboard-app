// The sheet for going out or to bed: what is still open or running, and what can be turned off with one tap.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { leaving, leavePicked } from '../leave.js';
import { machineName } from '../machines.js';
import { target } from '../music.js';
import { act, eyebrow, roomName, roomNameRaw, sheet, sinceText } from './parts.js';
import { playerNameRaw } from './music.js';

const ICONS = { lights: 'bulb', music: 'speaker', ac: 'snow', heating: 'radiator' };

/** The button on the start screen. */
export const leaveChip = (c) => `<button type="button" class="chip chip-btn" ${act('leave')}>${icon('moon')}<span>${c.t('leave.open')}</span></button>`;

export function leaveSheet(c) {
  const { s, d, cfg, t, tn, f } = c;
  const { off, kept, open, unsure, running } = leaving(d, cfg);
  const picked = leavePicked(off, s.leavePick).map(({ key }) => key);
  const heating = off.some(({ kind }) => kind === 'heating');
  const about = (item) => {
    if (item.kind === 'music') return [playerNameRaw(c, item.ids[0]), t('leave.playing'), icon(target(d, cfg, item.ids[0]).kind === 'speaker' ? 'speaker' : 'speakers')];
    const what = item.kind === 'lights' ? tn('leave.lamps', item.ids.length) : t(`leave.${item.kind}`);
    return [roomNameRaw(c, item.room), what, icon(ICONS[item.kind])];
  };
  const rows = off.map((item) => {
    const [name, what, ic] = about(item);
    const on = picked.includes(item.key);
    return `<li><button type="button" class="tile ed-row leave-row${on ? ' is-on' : ''}" role="checkbox" aria-checked="${on}" aria-label="${t('leave.pick', { name: `${name}, ${what}` })}" ${act('leave-pick', item.key)}><span class="pick-box">${on ? icon('check') : ''}</span>
      <span class="ed-name"><b>${esc(name)}</b><small>${what}</small></span><span class="ic-box">${ic}</span></button></li>`;
  }).join('');
  const notes = [
    ...open.map((room) => `<li><button type="button" class="attn-row" ${act('room', room)}><span class="ic-box">${icon('door')}</span><span class="attn-main"><b>${roomName(c, room)}</b><small>${t('leave.isOpen')}</small></span>${icon('chevron')}</button></li>`),
    ...unsure.map((room) => `<li><button type="button" class="attn-row" ${act('room', room)}><span class="ic-box">${icon('door')}</span><span class="attn-main"><b>${roomName(c, room)}</b><small>${t('leave.unsure')}</small></span>${icon('chevron')}</button></li>`),
    ...running.map((m) => `<li><div class="attn-row"><span class="ic-box">${icon({ washer: 'washer', dryer: 'dryer', dishwasher: 'dishes' }[m.kind || m.icon] || 'plug')}</span><span class="attn-main"><b>${m.kind ? t(`machine.${m.kind}`) : esc(machineName(m.name))}</b><small>${m.since ? t('machine.running.since', { at: sinceText(f, m.since) }) : t('machine.running')}</small></span></div></li>`),
  ].join('');
  const calm = !rows && !notes ? `<section class="tile leave-calm">${icon('check')}<p>${t(d.live && !Object.values(d.rooms).some((room) => room.door) ? 'leave.allOff' : 'leave.allDone')}</p></section>` : '';
  const head = `<div><h2 id="sheet-title">${t('leave.title')}</h2><p class="lead">${t('leave.lead')}</p></div>`;
  return sheet(c, head, `${calm}${notes ? `<section>${eyebrow(t('leave.look'))}<ul class="attn-list">${notes}</ul></section>` : ''}
    ${rows ? `<section>${eyebrow(t('leave.on'))}<ul class="ed-list leave-list">${rows}</ul>
      ${heating ? `<p class="muted ed-gap">${t('leave.note')}</p>` : ''}
      <div class="btn-row leave-go"><button type="button" class="btn btn-solid"${picked.length ? '' : ' disabled'} ${act('leave-go')}>${icon('power')}<span>${picked.length ? t('leave.go') : t('leave.nothing')}</span></button></div></section>` : ''}
    ${kept ? `<p class="muted">${tn('leave.kept', kept)}</p>` : ''}`);
}
