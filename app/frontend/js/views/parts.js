import { attempt } from '../attempt.js';
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { DEMO_CARDS, LABEL_MAX } from '../config.js';
import { unlockMethod } from '../lock.js';
import { needsHousehold } from './tablet.js';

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

/** Several choices at once: a tick box on each, so it does not look like the one choice of seg(). Same items. */
export const picks = (label, items) => `<div class="picks" role="group" aria-label="${label}">${items.map((item) => `<button type="button" class="btn pick${item.on ? ' is-on' : ''}" aria-pressed="${item.on ? 'true' : 'false'}" ${item.attrs}><i class="pick-box" aria-hidden="true">${item.on ? icon('check') : ''}</i><span>${item.label}</span></button>`).join('')}</div>`;

/** Native select. options: [{ value, label, selected }] with labels already escaped. */
export function select({ label, input, arg = '', options }) {
  const body = options.map((o) => `<option value="${esc(o.value)}"${o.selected ? ' selected' : ''}>${o.label}</option>`).join('');
  return `<select class="select" aria-label="${label}" data-input="${input}"${arg ? ` data-arg="${esc(arg)}"` : ''} data-fid="${input}:${esc(arg)}">${body}</select>`;
}

/** A committed text field of the editors. */
export const textInput = (label, input, arg, value) => `<input type="text" class="input" maxlength="${LABEL_MAX}" value="${esc(value)}" aria-label="${label}" data-input="${input}" data-arg="${esc(arg)}" data-fid="${input}:${esc(arg)}" autocomplete="off" autocapitalize="sentences" spellcheck="false">`;

/** The way to unlock while locked: a hold or a tap that opens the PIN pad. */
export function lockButton({ s, t }) {
  const how = unlockMethod(s.lock);
  return `<button type="button" class="btn lock-btn" aria-label="${t({ hold: 'lock.unlockHold', pin: 'lock.unlockPin', none: 'lock.unlockNone' }[how])}"${how === 'hold' ? ' data-hold="unlock"' : ''} ${act('unlock')}>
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
  const [dot, key] = !d.live ? ['is-warn', 'data.demo'] : s.downAt ? ['is-off', 'data.offline'] : ['is-ok', 'data.live'];
  const at = s.downAt;
  const today = !at || at.toDateString() === new Date().toDateString();
  const time = key !== 'data.offline' ? f.time(d.now.h, d.now.m) : today ? f.time(at.getHours(), at.getMinutes()) : f.stamp(at);
  return `<span class="data-state"><i class="dot ${dot}"></i>${t(key, { time })}</span>`;
}

const TITLES = { home: 'home.title', energy: 'energy.title', network: 'net.title' };

/** The open screen's title. Home greets only when somebody may be home: hidden people and a gated tablet leave that open. */
export function titleKey({ s, d, cfg }) {
  const all = s.view === 'home' && !((cfg.people && cfg.people.hidden) || []).length && !(d.live && needsHousehold(s));
  return all && d.people.length && d.people.every((p) => p.state === 'away' || p.state === 'zone') ? 'home.titleAway' : TITLES[s.view];
}

/** A screen's title. On a phone it is in the top bar (shell), beside the buttons. */
export const pageTitle = (c) => (c.s.layout === 'phone' ? '' : `<div class="title-row"><h1>${c.t(titleKey(c))}</h1>${dataState(c)}</div>`);

/** The top of a card, the same on every screen. */
export const cardHead = (ic, title, right = '') => `<header class="card-head"><span class="ic-box">${icon(ic)}</span><h2>${title}</h2>${right}</header>`;

/**
 * A sheet's top row, sticky while it scrolls: back (at the left) where there is
 * a sheet to go back to, the child lock and close. It is a row of its own, so
 * no control of the sheet ever scrolls beside or under them.
 */
export const sheetBar = (c, close, { lock = true, handle = true, back = '' } = {}) => `<div class="sheet-bar">
    ${back}${handle ? '<span class="sheet-handle" aria-hidden="true"></span>' : ''}${lock ? lockControl(c) : ''}
    <button type="button" class="icon-btn sheet-close" aria-label="${c.t('common.close')}" ${act(close)}>${icon('close')}</button></div>`;

/** A sheet over the page: the room, a settings screen or a picker. */
export const sheet = (c, head, body, { back = '', cls = '' } = {}) => `<div class="sheet-backdrop" data-action="close-sheet"></div>
  <div class="sheet${cls}" role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-scroll="sheet">
    ${sheetBar(c, 'close-sheet', { back })}
    <header class="sheet-head">${head}</header>${body}</div>`;

/**
 * A card, or with cls 'tile' a part of a sheet. When it cannot be drawn it says so in its place, and the
 * rest of the screen goes on (attempt.js). The name is what the diagnostics call it.
 */
export const piece = (c, name, draw, cls = 'card') => attempt(name, draw, () => `<section class="${cls} is-broken"><p>${icon('alert')}<span>${c.t('piece.failed')}</span></p></section>`);

/** The parts of a sheet, each on its own: a list of [name, draw]. */
export const pieces = (c, where, list) => list.map(([name, draw]) => piece(c, `${where}/${name}`, draw, 'tile')).join('');

/** A whole sheet: one that cannot be drawn can still be closed. */
export const sheetPiece = (c, name, draw) => attempt(name, draw, () => sheet(c, `<div><h2 id="sheet-title">${c.t('piece.sheet')}</h2></div>`,
  `<section class="tile is-broken"><p>${icon('alert')}<span>${c.t('piece.failed')}</span></p></section>`));

export const eyebrow = (left, right = '', ic = '') => `<div class="eyebrow"><h3>${ic ? icon(ic) : ''}${left}</h3>${right ? `<span>${right}</span>` : ''}</div>`;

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
 * gets move and hide buttons and its place in the order; every move works
 * without dragging. The arrows point the way the card goes (app.css). only: draw
 * just these cards, when a screen shows its cards in more than one place; place
 * names it for dragging, and tools adds a control to each card (where it goes).
 */
export function cardGrid(c, view, renderers, cls, only = () => true, { place = '', tools = () => '' } = {}) {
  const { s, d, cfg, t, tx } = c;
  const list = cfg.cards[view].filter((id) => renderers[id] && only(id) && !(d.live && DEMO_CARDS.includes(id)));
  const slots = list.map((id) => [id, piece(c, `${view}/${id}`, () => renderers[id](c))]).filter(([, body]) => body).map(([id, body], i, shown) => {
    if (!s.edit) return `<div class="card-slot slot-${id}">${body}</div>`;
    const name = tx(`card.${id}`);
    const btn = (action, val, ic, key, disabled) => `<button type="button" class="icon-btn is-small${val ? ' is-move' : ''}" aria-label="${t(key, { name })}"${disabled ? ' disabled' : ''} ${act(action, id, val)}>${icon(ic)}</button>`;
    return `<div class="card-slot slot-${id} is-editing" data-card="${id}"><div class="card-tools" role="group" aria-label="${esc(name)}"><span class="drag-grip" data-drag="card" title="${t('layout.drag')}" aria-hidden="true">${icon('dots')}</span><small>${id === 'stats' ? `${esc(name)}, ` : ''}${t('layout.position', { n: c.f.num(i + 1), total: c.f.num(shown.length) })}</small>${tools(id, name)}
      ${btn('card-move', 'up', 'up', 'layout.earlier', i === 0)}${btn('card-move', 'down', 'down', 'layout.later', i === shown.length - 1)}${btn('card-hide', '', 'hide', 'layout.hide', false)}</div>${body}</div>`;
  }).join('');
  return `<div class="grid ${cls}"${s.edit && place ? ` data-place="${place}"` : ''}>${slots}</div>`;
}

/** Since when, short: the time today, else the day. `seconds` as Home Assistant gives a moment. */
export function sinceText(f, seconds) {
  const at = new Date(seconds * 1000);
  return at.toDateString() === new Date().toDateString() ? f.time(at.getHours(), at.getMinutes()) : f.date(at, 'short');
}

/** The weather now, as "8 °C, cloudy"; what is not known is left out. */
export function weatherText({ d, t, f }) {
  const w = d.weather;
  if (!w) return '';
  return [w.temp === null ? '' : f.unit(w.temp, w.unit || '°C'), w.conditionKey ? t(w.conditionKey) : ''].filter(Boolean).join(', ');
}
