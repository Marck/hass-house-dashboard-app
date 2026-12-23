import { esc } from '../util.js';
import { icon } from '../icons.js';
import { LABEL_MAX } from '../config.js';
import { unlockMethod } from '../lock.js';

/**
 * Attributes for an interactive element. data-fid is a stable id used to put
 * keyboard focus back on the same control after a re-render.
 */
/** A paired tablet shows the household's configuration but does not change it; that is done on a phone. */
export const canEditConfig = (s) => !(s.me && s.me.kind === 'device');

export function act(action, arg = '', val = '') {
  const a = esc(arg);
  const v = esc(val);
  return `data-action="${action}"${a ? ` data-arg="${a}"` : ''}${v ? ` data-val="${v}"` : ''} data-fid="${action}:${a}:${v}"`;
}

export function toggle({ on, label, action, arg = '', val = '', disabled = false, tone = 'teal' }) {
  return `<button type="button" class="toggle tone-${tone}" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="${label}"${disabled ? ' disabled' : ''} ${act(action, arg, val)}><span class="toggle-knob"></span></button>`;
}

/** Segmented control. items: [{ label, icon, on, attrs }]. */
export function seg(label, items, cls = '') {
  const body = items.map((item) => `<button type="button" class="seg-item${item.on ? ' is-on' : ''}" aria-pressed="${item.on ? 'true' : 'false'}" ${item.attrs}>${item.icon ? icon(item.icon) : ''}<span>${item.label}</span>${item.badge || ''}</button>`).join('');
  return `<div class="seg${cls ? ` ${cls}` : ''}" role="group" aria-label="${label}">${body}</div>`;
}

/** Native select. options: [{ value, label, selected }] with labels already escaped. */
export function select({ label, input, arg = '', options }) {
  const body = options.map((o) => `<option value="${esc(o.value)}"${o.selected ? ' selected' : ''}>${o.label}</option>`).join('');
  return `<select class="select" aria-label="${label}" data-input="${input}"${arg ? ` data-arg="${esc(arg)}"` : ''} data-fid="${input}:${esc(arg)}">${body}</select>`;
}

/** A committed text field of the editors. */
export const textInput = (label, input, arg, value) => `<input type="text" class="input" maxlength="${LABEL_MAX}" value="${esc(value)}" aria-label="${label}" data-input="${input}" data-arg="${esc(arg)}" data-fid="${input}:${esc(arg)}" autocomplete="off" autocapitalize="sentences" spellcheck="false">`;

/** The way to unlock while locked: a hold or a tap that opens the PIN pad. */
export function lockButton({ s, t }) {
  const hold = unlockMethod(s.lock) === 'hold';
  return `<button type="button" class="btn lock-btn" aria-label="${t(hold ? 'lock.unlockHold' : 'lock.unlockPin')}"${hold ? ' data-hold="unlock"' : ''} ${act('unlock')}>
    ${icon('lock')}<span>${t('lock.locked')}</span><i class="hold-fill" aria-hidden="true"></i></button>`;
}

/**
 * The child lock control while the lock is on: unlock while locked, "lock now"
 * while unlocked. It is the top bar's last item, and every sheet repeats it in
 * its own bar, so a sheet never covers it and it never covers content.
 */
export function lockControl(c) {
  const { s, t } = c;
  if (!s.lock.enabled) return '';
  return s.locked ? lockButton(c)
    : `<button type="button" class="icon-btn lock-now" aria-label="${t('lock.now')}" ${act('lock-now')}>${icon('lock')}</button>`;
}

/**
 * Whether the numbers are real, in one place: beside the screen's title, and in
 * a room's sheet, which covers that title. Demo data never says "live", and
 * neither does a live screen whose connection is gone (s.downAt, main.js).
 */
export function dataState({ s, d, t, f }) {
  const [dot, key, at] = !d.live ? ['is-warn', 'data.demo', d.now] : s.downAt ? ['is-off', 'data.offline', s.downAt] : ['is-ok', 'data.live', d.now];
  return `<span class="data-state"><i class="dot ${dot}"></i>${t(key, { time: f.time(at.h, at.m) })}</span>`;
}

/** A screen's title. On a phone it is in the top bar (shell), beside the buttons. */
export const pageTitle = (c, key) => (c.s.layout === 'phone' ? '' : `<div class="title-row"><h1>${c.t(key)}</h1>${dataState(c)}</div>`);

/**
 * A sheet's top row, sticky while it scrolls: the child lock and close. It is a
 * row of its own, so no control of the sheet ever scrolls beside or under them.
 */
export const sheetBar = (c, close, { lock = true, handle = true } = {}) => `<div class="sheet-bar">
    ${handle ? '<span class="sheet-handle" aria-hidden="true"></span>' : ''}${lock ? lockControl(c) : ''}
    <button type="button" class="icon-btn sheet-close" aria-label="${c.t('common.close')}" ${act(close)}>${icon('close')}</button></div>`;

/** A sheet over the page: the room, a settings screen or a picker. */
export const sheet = (c, head, body) => `<div class="sheet-backdrop" data-action="close-sheet"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-scroll="sheet">
    ${sheetBar(c, 'close-sheet')}
    <header class="sheet-head">${head}</header>${body}</div>`;

export const eyebrow = (left, right = '', ic = '') => `<div class="eyebrow"><h3>${ic ? icon(ic) : ''}${left}</h3>${right ? `<span>${right}</span>` : ''}</div>`;

/** In live mode, the parts that still show demo data say so. */
export const demoNote = (c) => (c.d.live ? `<p class="menu-note is-warn">${c.t('live.demoNote')}</p>` : '');

// Names: a label the user typed wins over the built-in translated name.
// The Raw variants are unescaped, for use as a parameter of t().
export const roomNameRaw = (c, id) => {
  const room = c.d.rooms[id];
  return room.label || (room.nameKey ? c.tx(room.nameKey) : id);
};
export const roomName = (c, id) => esc(roomNameRaw(c, id));
export const floorNameRaw = (c, floor, key = 'nameKey') => floor.label || (floor[key] ? c.tx(floor[key]) : floor.id);
export const floorName = (c, floor, key) => esc(floorNameRaw(c, floor, key));

/** Ids are shown with a hyphen, so they read as labels rather than as code. */
export const showId = (id) => esc(String(id).replace(/_/g, '-'));

/**
 * The cards of one screen, in the user's order. In layout edit mode each card
 * gets move and remove buttons; every move works without dragging. only: draw
 * just these cards, when a screen shows its cards in more than one place.
 */
export function cardGrid(c, view, renderers, cls, only = () => true) {
  const { s, cfg, t, tx } = c;
  const list = cfg.cards[view].filter((id) => renderers[id] && only(id));
  const slots = list.map((id, i) => {
    const body = renderers[id](c);
    if (!body) return '';
    if (!s.edit) return `<div class="card-slot slot-${id}">${body}</div>`;
    const name = tx(`card.${id}`);
    const btn = (action, val, ic, key, disabled) => `<button type="button" class="icon-btn is-small" aria-label="${t(key, { name })}"${disabled ? ' disabled' : ''} ${act(action, id, val)}>${icon(ic)}</button>`;
    return `<div class="card-slot slot-${id} is-editing"><div class="card-tools" role="group" aria-label="${esc(name)}"><b>${esc(name)}</b>
      ${btn('card-move', 'up', 'up', 'layout.earlier', i === 0)}${btn('card-move', 'down', 'down', 'layout.later', i === list.length - 1)}${btn('card-hide', '', 'close', 'layout.remove', false)}</div>${body}</div>`;
  }).join('');
  return `<div class="grid ${cls}">${slots}</div>`;
}
