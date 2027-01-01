// Step 10 in the interface: the household PIN on a paired tablet, the places
// that wait for it, and what a signed-in person sets for each tablet. The
// backend decides (commands.js); this only shows its answers (GET /api/tablet).
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { act, toggle, seg, eyebrow, sheetBar, cardHead, roomName } from './parts.js';

export const PIN6 = 6;
export const TABLET_RIGHTS = ['lights', 'music', 'climate', 'switches', 'scenes', 'watering'];
export const TABLET_IDLE = [1, 2, 5, 10];

/** A paired tablet without its household window: calendar events, people and the network wait for the PIN. */
export const needsHousehold = (s) => Boolean(s.me && s.me.kind === 'device') && !(s.tablet && s.tablet.level === 'household');

/** In place of private data on a tablet. `id` keeps the card's place (and its morph key). */
export function householdGate(c, title, ic, id = '') {
  const { s, t } = c;
  const pin = Boolean(s.tablet && s.tablet.pins && s.tablet.pins.household);
  const body = pin
    ? `<div class="btn-row"><button type="button" class="btn" ${act('household-pin')}>${icon('lock')}<span>${t('household.enter')}</span></button></div>`
    : `<p class="muted">${t('household.noPin')}</p>`;
  return `<section class="card household-gate"${id ? ` id="${id}"` : ''}>${cardHead(ic, title)}
    <p>${t('household.help')}</p>${body}</section>`;
}

/** While the household window is open on a tablet: a way to close it. */
export function householdOpen({ s, t }) {
  if (!(s.me && s.me.kind === 'device' && s.tablet && s.tablet.level === 'household')) return '';
  return `<button type="button" class="chip chip-btn" ${act('household-close')}>${icon('lock')}${t('household.close')}</button>`;
}

/**
 * Six digits of a new PIN. The first time they are only kept, the second time
 * they must be the same; if not, it starts again. Returns the PIN to save, or null.
 */
export function newPin(p) {
  const { entry, first } = p;
  p.entry = '';
  p.first = first ? '' : entry;
  p.wrong = Boolean(first) && first !== entry;
  return first && first === entry ? entry : null;
}

/** The 6-digit pad: the household or unlock PIN on a tablet, or a person setting one. */
export function pin6Pad(c) {
  const { s, t } = c;
  const p = s.pin6;
  const step = p.first ? 'repeat' : 'set';
  const title = p.mode === 'set' ? t(`household.${step}${p.which === 'household' ? 'Household' : 'Unlock'}`) : t(p.mode === 'household' ? 'household.enter' : 'lock.enterPin');
  const dots = Array.from({ length: PIN6 }, (_, i) => `<i class="${i < p.entry.length ? 'is-on' : ''}"></i>`).join('');
  const key = (digit) => `<button type="button" class="pin-key" ${act('pin6-digit', String(digit))}>${digit}</button>`;
  return `<div class="sheet-backdrop" data-action="pin6-cancel"></div>
    <div class="sheet pinpad" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      ${sheetBar(c, 'pin6-cancel', { lock: false, handle: false })}
      <h2 id="sheet-title">${title}</h2>
      ${p.mode === 'set' ? `<p class="muted">${t(p.first ? 'household.repeatRule' : 'household.pinRule')}</p>` : ''}
      <p class="pin-dots${p.wrong ? ' is-wrong' : ''}" role="status" aria-label="${t('lock.pinProgress', { n: p.entry.length, total: PIN6 })}">${dots}</p>
      <div class="pin-keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(key).join('')}
        <span></span>${key(0)}<button type="button" class="pin-key is-plain" aria-label="${t('lock.pinBack')}" ${act('pin6-back')}>${icon('erase')}</button></div>
    </div>`;
}

const row = (ic, title, help, control, cls = '') => `<div class="tile ed-row${cls}"><span class="ic-box">${icon(ic)}</span>
  <span class="ed-name"><b>${title}</b><small>${help}</small></span>${control}</div>`;

/**
 * A person's change to one tablet, shown at once while it is saved: the switch
 * moves on the tap, not after the answer. Returns the tablet state with the
 * change, or the same state when there is no such tablet. The backend's answer
 * replaces it afterwards, so a refused change springs back.
 */
export function withTabletChange(tablet, id, change) {
  const tab = tablet && tablet.tablets && tablet.tablets[id];
  if (!tab) return tablet;
  const next = { ...tab, ...change, rights: { ...tab.rights, ...(change.rights || {}) } };
  return { ...tablet, tablets: { ...tablet.tablets, [id]: next } };
}

/** Whether this person signed in long ago for what needs a recent sign-in, and then the way to do it again. */
export const signInAgain = ({ s, t }, key) => (s.tablet && s.tablet.recent === false
  ? `<p class="menu-note is-warn">${t(key)} <button type="button" class="btn is-small" ${act('sign-in-again')}><span>${t('tablet.signInAgain')}</span></button></p>` : '');

/** What a person sets for one tablet: rights, how it unlocks, both PINs, lock now. */
export function tabletPanel(c, id) {
  const { s, t } = c;
  const tab = s.tablet && s.tablet.tablets && s.tablet.tablets[id];
  if (!tab) return '';
  const recent = Boolean(s.tablet.recent);
  const off = !recent;
  const rights = TABLET_RIGHTS.map((key) => row(key === 'lights' ? 'bulb' : 'home', t(`rights.${key}`), t(`rights.${key}Help`),
    toggle({ on: Boolean(tab.rights[key]), label: t(`rights.${key}`), action: 'tablet-right', arg: id, val: key, disabled: off }))).join('');
  // Where: the whole house, or the rooms that are ticked.
  const some = Array.isArray(tab.rooms);
  const where = `${eyebrow(t('tablet.where'))}${seg(t('tablet.where'), [false, true].map((only) => ({ label: t(only ? 'tablet.where.some' : 'tablet.where.all'), on: some === only, attrs: `${act('tablet-rooms', id, only ? 'some' : 'all')}${off ? ' disabled' : ''}` })), 'seg-full')}
    ${some ? `<div class="chips tablet-rooms">${Object.keys(c.d.rooms).map((room) => `<button type="button" class="chip chip-btn${tab.rooms.includes(room) ? ' is-teal' : ''}" aria-pressed="${tab.rooms.includes(room)}" ${act('tablet-room', id, room)}${off ? ' disabled' : ''}>${tab.rooms.includes(room) ? icon('check') : ''}<span>${roomName(c, room)}</span></button>`).join('')}</div>
      <p class="muted">${t(tab.rooms.length ? 'tablet.where.hint' : 'tablet.where.none')}</p>` : ''}`;
  const method = seg(t('tablet.method'), ['hold', 'pin'].map((m) => ({
    label: t(`tablet.method.${m}`), on: tab.method === m, attrs: `${act('tablet-method', id, m)}${off || (m === 'pin' && !tab.pins.unlock) ? ' disabled' : ''}`,
  })));
  const idle = seg(t('tablet.idle'), TABLET_IDLE.map((n) => ({ label: t('tablet.minutes', { n }), on: tab.idle === n, attrs: `${act('tablet-idle', id, String(n))}${off ? ' disabled' : ''}` })));
  const pinButton = (name, which, label) => `<button type="button" class="btn" aria-label="${t(`tablet.pin.${which}`)}: ${label}" ${act(name, id, which)}${off ? ' disabled' : ''}><span>${label}</span></button>`;
  const pinRow = (which) => row('lock', t(`tablet.pin.${which}`), t(tab.pins[which] ? 'tablet.pin.set' : 'tablet.pin.none'),
    `<span class="btn-row">${pinButton('tablet-pin', which, t(tab.pins[which] ? 'tablet.pin.change' : 'tablet.pin.add'))}${tab.pins[which] ? pinButton('tablet-pin-remove', which, t('tablet.pin.remove')) : ''}</span>`, ' ed-wrap');
  // Its PINs went off after too many tries, and it unlocks with one: only a person can open it again.
  const shut = tab.method === 'pin' && !tab.pins.unlock;
  return `<div class="tablet-panel">${signInAgain(c, 'tablet.recent')}
    <p class="muted">${t(`tablet.level.${tab.level}`)}${tab.pinsOff ? ` ${t('tablet.pinsOff')}` : ''}${shut ? ` ${t('tablet.shut')}` : ''}</p>
    ${eyebrow(t('tablet.rights'))}${rights}
    ${where}
    ${eyebrow(t('tablet.unlock'))}<div class="tile ed-row ed-wrap">${method}${idle}</div>
    ${pinRow('unlock')}${pinRow('household')}
    <div class="btn-row"><button type="button" class="btn" ${act('tablet-lock', id)}>${icon('lock')}<span>${t('tablet.lockNow')}</span></button></div></div>`;
}

/** Commands for the whole household: their state, stop and turn back on; sign out everywhere. */
export function commandsSettings(c) {
  const { s, t } = c;
  if (!(s.me && s.me.kind === 'person')) return '';
  const state = (s.tablet && s.tablet.commands) || 'off';
  const recent = Boolean(s.tablet && s.tablet.recent);
  const button = state === 'on'
    ? `<button type="button" class="btn btn-danger" ${act('commands-stop')}><span>${t('commands.stop')}</span></button>`
    : (state === 'stopped' ? `<button type="button" class="btn" ${act('commands-resume')}${recent ? '' : ' disabled'}><span>${t('commands.resume')}</span></button>` : '');
  return `${eyebrow(t('commands.heading'))}${row('gear', t(`commands.state.${state}`), t(`commands.state.${state}Help`), button, ' ed-wrap')}
    <div class="btn-row"><button type="button" class="btn" ${act('sign-out-everywhere')}><span>${t('commands.signOutEverywhere')}</span></button></div>`;
}

/** A paired tablet's own line in the settings: the household window and how to open or close it. */
export function tabletSelf(c) {
  const { s, t } = c;
  if (!(s.me && s.me.kind === 'device') || !s.tablet) return '';
  const open = s.tablet.level === 'household';
  const hasPin = Boolean(s.tablet.pins && s.tablet.pins.household);
  const control = open
    ? `<button type="button" class="btn" ${act('household-close')}><span>${t('household.close')}</span></button>`
    : (hasPin ? `<button type="button" class="btn" ${act('household-pin')}><span>${t('household.enter')}</span></button>` : '');
  return row('lock', t(`tablet.level.${s.tablet.level}`), esc(t(open ? 'household.openHelp' : (hasPin ? 'household.help' : 'household.noPin'))), control, ' ed-wrap');
}
