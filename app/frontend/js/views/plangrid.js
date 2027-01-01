// The floor, or the plot of the house, seen from above: everything on a grid, to
// drag, resize and add. Every change also works with the buttons under it, and
// the drawing follows at once.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { ownPlan, planItems, roomOfArea } from '../config.js';
import { PLOT_KINDS, PLOT_MAX, canHavePanels, canHaveRoom, canHaveWater, canResize, isArranged, isFixture, plotFree, plotItems } from '../house.js';
import { PARTS_MAX, PLAN_PARTS, ROOM_LOOKS, isFree, nudged, overlaps, resized } from '../plan.js';
import { act, floorName, floorNameRaw, roomName, roomNameRaw, select, showId, textInput } from './parts.js';

const PART_ICONS = {
  terrace: 'tiles', balcony: 'tiles', path: 'tiles', garden: 'tree', tree: 'tree', cypress: 'tree', bush: 'tree', hedge: 'tree', pool: 'drop', stairs: 'stairs', hallway: 'door', carport: 'car', shed: 'home', wing: 'home', solar: 'sun',
};
/** Empty units around it, so something can also go to its left or behind it. */
const MARGIN = { phone: 1, wide: 2 };
const pct = (v, of) => `${((v / of) * 100).toFixed(3)}%`;

const standsOn = (item) => item.kind === 'stairs' || item.layer === 'up';
/** Where in an item its name goes: in the middle, or beside what stands on it. Across and down, from 0 to 1. */
const NAME_SPOTS = [[0.5, 0.5], [0.5, 1], [0.5, 0], [0, 0.5], [1, 0.5], [0, 1], [1, 1], [0, 0], [1, 0]];
const FLEX = { 0: 'flex-start', 0.5: 'center', 1: 'flex-end' };
export function nameSpot(items, item) {
  const [x, y, w, h] = item.pos;
  const on = standsOn(item) ? [] : items.filter((o) => standsOn(o) && overlaps(o.pos, item.pos));
  const [nw, nh] = [Math.min(w, 2.5), Math.min(h, 1)];
  return NAME_SPOTS.find(([u, v]) => !on.some((o) => overlaps(o.pos, [x + (w - nw) * u, y + (h - nh) * v, nw, nh]))) || NAME_SPOTS[0];
}

/** How a room looks: the choice in its own settings and under the grid. */
export const lookSelect = ({ t, cfg }, id, name) => select({
  label: t('edit.lookOf', { name }), input: 'room-look', arg: id,
  options: [{ value: '', label: t('edit.look.auto'), selected: !cfg.rooms[id].look }].concat(ROOM_LOOKS.map((look) => ({ value: look, label: t(look === 'room' ? 'edit.look.room' : `part.${look}`), selected: cfg.rooms[id].look === look }))),
});

/** How far a button moves a lamp, in units of the grid. */
export const LAMP_STEP = 0.25;
const LAMP_STEPS = { left: [-1, 0], up: [0, -1], down: [0, 1], right: [1, 0] };
/** Where a lamp goes after a step, in parts of its room; null against the wall. */
export function lampStepped([u, v], [, , w, h], dir) {
  const [dx, dy] = LAMP_STEPS[dir];
  const to = [u + (dx * LAMP_STEP) / w, v + (dy * LAMP_STEP) / h].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 100) / 100);
  return to.join() === [u, v].join() ? null : to;
}

/** The lamps of the chosen room: on the grid to drag, and under it as buttons. lamps: [{ id, name, at }], `at` null without a place. */
function lampParts(c, room, lamps, { cols, rows, margin }) {
  const { s, t } = c;
  if (!lamps.length) return { marks: '', tools: '' };
  const [x, y, w, h] = room.pos;
  const chosen = lamps.find((lamp) => lamp.id === s.planLamp && lamp.at);
  const marks = lamps.filter((lamp) => lamp.at).map(({ id, name, at: [u, v] }) => {
    const [left, top] = [x + u * w, y + v * h].map((at) => Number(at.toFixed(3)));
    const on = chosen && chosen.id === id;
    return `<button type="button" class="ed-lamp${on ? ' is-on' : ''}" aria-pressed="${Boolean(on)}" aria-label="${esc(name)}" data-item="${esc(id)}" data-pos="${left},${top}" data-room="${room.pos.join()}" data-drag="lamp"
      data-style="left:${pct(left + margin, cols)};top:${pct(top + margin, rows)}" ${act('lamp-pick', id, 'grid')}><i>${icon('bulb')}</i></button>`;
  }).join('');
  // A plus: not on the plan yet. The others are chosen, to move or take away.
  const chips = lamps.map(({ id, name, at }) => {
    const on = Boolean(chosen && chosen.id === id);
    const is = at ? `aria-pressed="${on}"` : `aria-label="${t('edit.lampAdd', { name })}"`;
    return `<button type="button" class="btn${on ? ' is-on' : ''}" ${is} ${act('lamp-pick', id)}>${icon(at ? 'bulb' : 'plus')}<span>${esc(name)}</span></button>`;
  }).join('');
  const step = (dir) => `<button type="button" class="icon-btn is-small${dir === 'left' ? ' is-left' : dir === 'right' ? ' is-right' : ''}" aria-label="${t(`edit.step.${dir}`, { name: chosen.name })}"${lampStepped(chosen.at, room.pos, dir) ? '' : ' disabled'} ${act('lamp-step', chosen.id, dir)}>${icon(dir === 'down' ? 'down' : 'up')}</button>`;
  const move = chosen ? `<div class="ed-row"><b class="ed-name">${esc(chosen.name)}</b></div><div class="btn-row"><span class="ed-steps">${Object.keys(LAMP_STEPS).map(step).join('')}</span><button type="button" class="btn" aria-label="${esc(chosen.name)}: ${t('edit.lampOff')}" ${act('lamp-off', chosen.id)}><span>${t('edit.lampOff')}</span></button></div>` : '';
  return { marks, tools: `<div class="ed-lamps" role="group" aria-label="${t('edit.lamps')}"><p class="field-label">${t('edit.lamps')}</p><div class="btn-row">${chips}</div>${move}<p class="muted">${t('edit.lampsHint')}</p></div>` };
}

/** items: [{ id, kind, name, pos, fixed, remove, own, extra, link, lamps }]. link: what it is in Home Assistant, a choice. does: the actions behind the buttons. */
function grid(c, { which, items, least, does, title, hint, auto, kinds, full, addTo }) {
  const { s, t } = c;
  const margin = s.layout === 'phone' ? MARGIN.phone : MARGIN.wide;
  const cols = Math.max(least[0], ...items.map(({ pos }) => pos[0] + pos[2])) + margin * 2;
  const rows = Math.max(least[1], ...items.map(({ pos }) => pos[1] + pos[3])) + margin * 2;
  const chosen = items.find((i) => i.id === s.planItem);
  // What stands on something comes after it.
  const cells = [...items].sort((a, b) => Number(standsOn(a)) - Number(standsOn(b))).map((item) => {
    const [x, y, w, h] = item.pos;
    const on = item === chosen;
    const [across, down] = nameSpot(items, item);
    // Two trees are told apart by where they stand; without the picture by a number.
    const same = items.filter((i) => i.name === item.name);
    const label = same.length > 1 ? ` aria-label="${esc(item.name)} ${same.indexOf(item) + 1}"` : '';
    return `<button type="button" class="ed-item is-${item.look || item.kind}${standsOn(item) ? ' is-up' : ''}${on ? ' is-on' : ''}" aria-pressed="${on}"${label} data-item="${esc(item.id)}" data-pos="${item.pos.join()}" data-drag="plan"
      data-style="left:${pct(x + margin, cols)};top:${pct(y + margin, rows)};width:${pct(w, cols)};height:${pct(h, rows)};justify-content:${FLEX[across]};align-items:${FLEX[down]}" ${act('plan-pick', item.id)}><span>${esc(item.name)}</span>${on && !item.fixed ? '<i class="ed-corner" data-drag="size" aria-hidden="true"></i>' : ''}</button>`;
  }).join('');

  const step = (dir) => `<button type="button" class="icon-btn is-small${dir === 'left' ? ' is-left' : dir === 'right' ? ' is-right' : ''}" aria-label="${t(`edit.step.${dir}`, { name: chosen.name })}"${nudged(items, chosen, dir) ? '' : ' disabled'} ${act(does.step, chosen.id, dir)}>${icon(dir === 'down' ? 'down' : 'up')}</button>`;
  const size = (key) => `<button type="button" class="btn" ${resized(items, chosen, key) ? '' : 'disabled '}${act(does.step, chosen.id, key)}><span>${t(`edit.size.${key}`)}</span></button>`;
  const label = () => t('edit.partName', { part: t(`part.${chosen.kind}`) });
  const tools = !chosen ? `<p class="muted">${t('edit.pickItem')}</p>` : `<div class="ed-tools" role="group" aria-label="${esc(chosen.name)}">
      <div class="ed-row">${chosen.kind === 'room' ? `<b class="ed-name">${esc(chosen.name)}</b>` : `<label class="field ed-name"><span>${label()}</span>${textInput(label(), does.label, chosen.id, chosen.own)}</label>`}
        ${chosen.kind === 'room' ? `<button type="button" class="icon-btn is-small" aria-label="${t('edit.roomSettings', { name: chosen.name })}" ${act('room-config', chosen.id)}>${icon('gear')}</button>`
    : chosen.remove ? `<button type="button" class="icon-btn is-small" aria-label="${t('edit.removePart', { name: chosen.name })}" ${act(does.remove, chosen.id)}>${icon('trash')}</button>` : ''}</div>
      <div class="btn-row"><span class="ed-steps">${['left', 'up', 'down', 'right'].map(step).join('')}</span>${chosen.fixed ? '' : ['wider', 'narrower', 'deeper', 'shallower'].map(size).join('')}${chosen.extra || ''}</div>${chosen.link || ''}</div>`;
  const hung = chosen && chosen.lamps ? lampParts(c, chosen, chosen.lamps, { cols, rows, margin }) : { marks: '', tools: '' };
  const add = kinds.map((kind) => `<button type="button" class="btn" ${full ? 'disabled ' : ''}${act(does.add, addTo, kind)}>${icon(PART_ICONS[kind])}<span>${t(`part.${kind}`)}</span></button>`).join('');
  const armed = s.confirm === `${does.auto}:${addTo}`;
  const autoBtn = auto ? `<button type="button" class="btn${armed ? ' btn-danger is-armed' : ''}" ${act(does.auto, addTo)}><span>${t(armed ? 'edit.autoConfirm' : 'edit.auto')}</span></button>` : '';
  return `<section class="tile ed-plan"><header class="ed-row"><b class="ed-name">${title}</b>${autoBtn}</header>
    <p class="muted">${hint}</p>
    <div class="ed-grid" data-grid="${which}" data-cols="${cols}" data-rows="${rows}" data-margin="${margin}" data-style="aspect-ratio:${cols} / ${rows};background-size:${(100 / cols).toFixed(3)}% ${(100 / rows).toFixed(3)}%">${cells}${hung.marks}</div>
    ${tools}${hung.tools}
    <p class="field-label">${t('edit.addPart')}</p><div class="btn-row" role="group" aria-label="${t('edit.addPart')}">${add}</div>
    ${full ? `<p class="muted">${t('edit.partsFull')}</p>` : ''}</section>`;
}

const linkField = (label, field, hint) => `<div><label class="field"><span>${label}</span>${field}</label><p class="muted">${hint}</p></div>`;

/** The areas of Home Assistant for a part, each with where it is now: choosing it moves it here. */
function areaLink(c, part, name) {
  const { t, d, cfg } = c;
  const areas = Object.keys(d.ha.areas);
  if (!areas.length || !ROOM_LOOKS.includes(part.kind)) return '';
  const now = (areaId) => {
    const room = roomOfArea(cfg, d, areaId);
    if (!room || !d.rooms[room.id]) return '';
    return ` (${room.whole ? floorName(c, d.floors.find((fl) => fl.id === d.rooms[room.id].floor)) : t('edit.linkPartOf', { name: roomNameRaw(c, room.id) })})`;
  };
  return linkField(t('edit.linkArea'), select({
    label: t('edit.linkAreaOf', { name }), input: 'part-link', arg: part.id,
    options: [{ value: '', label: t('edit.linkNone'), selected: true }].concat(areas.map((id) => ({ value: id, label: `${esc(c.tx(d.ha.areas[id].nameKey)) || showId(id)}${now(id)}` }))),
  }), t('edit.linkAreaHint'));
}

/** The rooms for something on the plot: it then opens that room and shows its lights. */
function roomLink(c, item, name) {
  const { t, d } = c;
  const rooms = d.floors.flatMap((fl) => fl.rooms.map((id) => ({ value: id, label: `${roomName(c, id)} (${floorName(c, fl)})`, selected: id === item.room })));
  if (!rooms.length || !canHaveRoom(item.kind)) return '';
  return linkField(t('house.room'), select({
    label: t('house.roomOf', { name }), input: 'house-room', arg: item.id, options: [{ value: '', label: t('edit.linkNone'), selected: !item.room }].concat(rooms),
  }), t('house.roomHint'));
}

export function planGrid(c, floor) {
  const fl = c.cfg.floors.find((x) => x.id === floor.id);
  const parts = fl.parts || [];
  const items = planItems(c.cfg, c.d, fl).map((item) => {
    const part = parts.find((p) => p.id === item.id);
    const name = part ? part.label || c.t(`part.${part.kind}`) : roomNameRaw(c, item.id);
    const link = part ? areaLink(c, part, name) : linkField(c.t('edit.look'), lookSelect(c, item.id, name), c.t('edit.lookHint'));
    const at = (c.cfg.rooms[item.id] || {}).lamps || {};
    const lamps = part ? null : c.d.rooms[item.id].lights.map((id) => ({ id, name: c.tx(c.d.lights[id].nameKey), at: at[id] || null }));
    return { ...item, name, own: part ? part.label : '', remove: Boolean(part), link, lamps };
  });
  return grid(c, {
    which: 'floor', items, least: [9, 5], kinds: PLAN_PARTS, full: parts.length >= PARTS_MAX, addTo: fl.id, auto: ownPlan(c.cfg, fl),
    title: c.t('edit.arrange', { floor: floorNameRaw(c, floor) }), hint: c.t('edit.arrangeHint'), does: { step: 'plan-step', add: 'part-add', remove: 'part-remove', label: 'part-label', auto: 'plan-auto' },
  });
}

const plotName = (c, item) => item.label || (item.room && c.d.rooms[item.room] ? roomNameRaw(c, item.room) : c.t(`part.${item.kind}`));
/** shown: the callouts on the drawing; a battery or generator the house does not have is not on the grid either. */
export function plotGrid(c, shown) {
  const { t, cfg: { house } } = c;
  const toggle = (item, key, ic) => `<button type="button" class="btn${item[key] ? ' is-on' : ''}" aria-pressed="${item[key]}" ${act('house', key, item.id)}>${icon(ic)}<span>${t(`house.${key}`)}</span></button>`;
  const items = plotItems(house).filter(({ kind }) => !['battery', 'generator'].includes(kind) || shown.includes(kind)).map((item) => ({
    ...item, name: plotName(c, item), own: item.label, remove: !isFixture(item.kind), fixed: !canResize(item.kind), link: roomLink(c, item, plotName(c, item)),
    extra: (canHavePanels(item.kind) ? toggle(item, 'panels', 'sun') : '') + (canHaveWater(item.kind) ? toggle(item, 'water', 'drop') : ''),
  }));
  return grid(c, {
    which: 'house', items, least: [12, 9], kinds: PLOT_KINDS, full: house.items.length >= PLOT_MAX, addTo: 'house', auto: isArranged(house),
    title: t('house.arrange'), hint: t('house.arrangeHint'), does: { step: 'house-step', add: 'house-add', remove: 'house-remove', label: 'house-label', auto: 'house-auto' },
  });
}

/** Whether an item may be dropped there (drag.js asks while it moves). */
export function planFree(cfg, d, id, pos) {
  if (cfg.house.items.some((item) => item.id === id)) return plotFree(cfg.house, id, pos);
  const fl = cfg.floors.find((x) => x.rooms.includes(id) || (x.parts || []).some((p) => p.id === id));
  const items = fl ? planItems(cfg, d, fl) : [];
  const item = items.find((i) => i.id === id);
  return Boolean(item) && isFree(items, item, pos);
}
