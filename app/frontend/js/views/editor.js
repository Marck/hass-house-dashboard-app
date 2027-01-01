// Configuration screens: floors and rooms, a room's links to Home Assistant
// areas and entities, card layout, and the optional data sources.
import { calendarSettings, eveningSettings } from './calendar.js';
import { dayFirst, esc } from '../util.js';
import { icon } from '../icons.js';
import { roomEntities, evStats, netModel, netStats, shownFloor } from '../model.js';
import { COST_KEYS, COST_PERIODS, FEE_PERIODS, COST_SLOTS, costAt, costSpan, EV_SLOTS, EV_ACCEPTS, ENERGY_SLOTS, ENERGY_ACCEPTS, NET_SOURCES, DEMO_CARDS, hiddenCards, netSources, entityOption, personHidden } from '../config.js';
import { LOCK_SCOPES, LOCK_METHODS, LOCK_IDLE_MINUTES, PIN_LENGTH } from '../lock.js';
import { costChoices, perOf } from '../costs.js';
import { BUILD } from '../build-info.js';
import { act, toggle, seg, select, eyebrow, sheet, textInput, roomNameRaw, floorName, floorNameRaw, showId, canEditConfig, pieces } from './parts.js';
import { machineSettings } from './machines.js';
import { musicSettings } from './music.js';
import { lookSelect, planGrid } from './plangrid.js';
import { helperSettings, kindName, sceneSettings } from './scenes.js';
import { bellSettings, bellSound } from './ring.js';
import { deviceChoices, nightChoices, startChoices, accessSettings } from './onboard.js';
import { evValueText, SLOT_ICONS } from './ev.js';

const KIND_ICONS = { camera: 'camera', scene: 'star', speaker: 'speaker', light: 'bulb', switch: 'power', climate: 'radiator', door: 'door', motion: 'walk', temp: 'gauge' };

const iconBtn = (action, arg, val, ic, label, disabled = false, cls = '') => `<button type="button" class="icon-btn is-small${cls}" aria-label="${label}"${disabled ? ' disabled' : ''} ${act(action, arg, val)}>${icon(ic)}</button>`;

const floorOptions = (c, current) => c.d.floors.map((fl) => ({ value: fl.id, label: floorName(c, fl), selected: fl.id === current }));

/** Shown under the top bar while the card layout is being edited. */
export function editBar(c) {
  const { s, cfg, t } = c;
  const hidden = hiddenCards(cfg, s.view).filter((id) => !(c.d.live && DEMO_CARDS.includes(id)));
  const add = hidden.map((id) => `<button type="button" class="btn" ${act('card-show', id)}>${icon('plus')}<span>${t(`card.${id}`)}</span></button>`).join('');
  return `<div class="banner is-edit" role="region" aria-label="${t('layout.title')}"><span class="ic-box">${icon('edit')}</span>
    <p><b>${t('layout.title')}</b><small>${t(hidden.length ? 'layout.hintHidden' : 'layout.hint')}</small></p>
    <div class="btn-row">${add}
      <button type="button" class="btn" ${act('settings')}>${icon('gear')}<span>${t('settings.title')}</span></button>
      <button type="button" class="btn${s.confirm === 'layout' ? ' btn-danger is-armed' : ''}" ${act('layout-reset')}><span>${t(s.confirm === 'layout' ? 'settings.backup.resetConfirm' : 'layout.reset')}</span></button>
      <button type="button" class="btn btn-solid" ${act('edit-layout')}><span>${t('common.done')}</span></button></div></div>`;
}

/** Floors and their rooms: add, rename, reorder, move between floors, remove. */
export function planEditor(c) {
  const { d, t } = c;
  const floors = d.floors.map((fl, fi) => {
    const name = floorNameRaw(c, fl);
    const rooms = fl.rooms.map((id, ri) => {
      const rname = roomNameRaw(c, id);
      return `<li class="ed-row ed-room"><span class="ic-box">${icon(d.rooms[id].icon)}</span><b class="ed-name">${esc(rname)}</b>
        ${select({ label: t('edit.roomFloor', { name: rname }), input: 'room-floor', arg: id, options: floorOptions(c, fl.id) })}
        ${iconBtn('room-move', id, 'up', 'up', t('edit.moveUp', { name: rname }), ri === 0)}
        ${iconBtn('room-move', id, 'down', 'down', t('edit.moveDown', { name: rname }), ri === fl.rooms.length - 1)}
        ${iconBtn('room-config', id, '', 'gear', t('edit.roomSettings', { name: rname }), false, ' ed-gear')}</li>`;
    }).join('');
    return `<section class="tile ed-floor">
      <header class="ed-row">${textInput(t('edit.floorName'), 'floor-label', fl.id, name)}
        ${iconBtn('floor-move', fl.id, 'up', 'up', t('edit.moveUp', { name }), fi === 0)}
        ${iconBtn('floor-move', fl.id, 'down', 'down', t('edit.moveDown', { name }), fi === d.floors.length - 1)}
        ${iconBtn('floor-remove', fl.id, '', 'trash', t('edit.removeFloor', { name }))}</header>
      ${rooms ? `<ul class="ed-list">${rooms}</ul>` : `<p class="muted">${t('edit.noRooms')}</p>`}
      <button type="button" class="btn btn-dashed" aria-label="${t('edit.addRoom')}: ${esc(name)}" ${act('room-add', fl.id)}>${icon('plus')}<span>${t('edit.addRoom')}</span></button>
    </section>`;
  }).join('');
  return `<div class="editor" role="group" aria-label="${t('edit.title')}">
    <div class="editor-head"><h2>${t('edit.title')}</h2><button type="button" class="btn btn-solid" ${act('plan-edit', 'done')}><span>${t('common.close')}</span></button></div>
    ${planGrid(c, shownFloor(d, c.s.floor))}
    <p class="muted">${t('edit.hint')}</p>${floors}
    <button type="button" class="btn btn-dashed" ${act('floor-add')}>${icon('plus')}<span>${t('edit.addFloor')}</span></button></div>`;
}

/** A room's own settings: name, floor, linked areas and the entities it shows. */
// Kinds a person could switch once commands exist (step 10); only those can be locked.
const CONTROLLABLE = ['light', 'switch', 'climate', 'speaker'];
// Private kinds a person may show to guests (the backend's EXEMPT_DOMAINS).
const GUEST_KINDS = ['camera'];

/** The per-entity options under an entity row: read-only, and ignore when unavailable. */
function entityOptions(c, e, ename) {
  const { s, t, cfg } = c;
  const opt = (key, label, help, extra = '') => `<span class="ed-opt"><span class="ed-name"><b>${label}</b><small>${help}</small></span>${extra}</span>`;
  const readOnly = entityOption(cfg, e.id, 'readOnly');
  const unlocking = readOnly && s.confirm === `ro:${e.id}`;
  const lock = CONTROLLABLE.includes(e.kind) ? opt('readOnly', t('roomcfg.readOnly'), t(unlocking ? 'roomcfg.readOnlyConfirm' : 'roomcfg.readOnlyHelp'),
    toggle({ on: readOnly, label: t('roomcfg.readOnlyFor', { name: ename }), action: 'entity-readonly', arg: e.id, tone: unlocking ? 'amber' : 'teal' })) : '';
  // A scene is not something that is offline in a room.
  const quiet = e.kind === 'scene' ? '' : opt('ignoreOffline', t('roomcfg.ignoreOffline'), t('roomcfg.ignoreOfflineHelp'),
    toggle({ on: entityOption(cfg, e.id, 'ignoreOffline'), label: t('roomcfg.ignoreOfflineFor', { name: ename }), action: 'entity-ignore', arg: e.id }));
  // A switch is controlled only once enabled for commands (step 10); enabling needs a second tap. A scene or script
  // does not: starting one asks.
  const enabled = entityOption(cfg, e.id, 'commands');
  const enabling = !enabled && e.kind !== 'scene' && s.confirm === `cmd:${e.id}`;
  const kind = { switch: ['roomcfg.commandsHelp', 'roomcfg.commandsConfirm'], scene: ['scenes.help'] }[e.kind];
  const commands = kind ? opt('commands', t('roomcfg.commands'), t(kind[Number(enabling)]),
    toggle({ on: enabled, label: t('roomcfg.commandsFor', { name: ename }), action: 'entity-commands', arg: e.id, tone: enabling ? 'amber' : 'teal' })) : '';
  // Private by default (step 10): a camera a person makes visible shows on every paired tablet, a babycam say.
  const guest = entityOption(cfg, e.id, 'guest');
  const exposing = !guest && s.confirm === `guest:${e.id}`;
  const guestOpt = GUEST_KINDS.includes(e.kind) ? opt('guest', t('roomcfg.guest'), t(exposing ? 'roomcfg.guestConfirm' : 'roomcfg.guestHelp'),
    toggle({ on: guest, label: t('roomcfg.guestFor', { name: ename }), action: 'entity-guest', arg: e.id, tone: exposing ? 'amber' : 'teal' })) : '';
  return `<div class="ed-opts">${lock}${commands}${guestOpt}${quiet}</div>`;
}

export function roomConfigSheet(c, id) {
  const { s, d, cfg, t, tn } = c;
  const room = d.rooms[id];
  const roomConfig = cfg.rooms[id];
  const name = roomNameRaw(c, id);
  const found = roomEntities(d, roomConfig);
  const floor = d.floors.find((fl) => fl.id === room.floor);
  const areaName = (areaId) => (d.ha.areas[areaId] ? t(d.ha.areas[areaId].nameKey) : showId(areaId));
  const entityName = (entityId) => {
    const e = d.ha.entities[entityId];
    const own = { light: d.lights, switch: d.switches, climate: d.climate, speaker: d.speakers, camera: d.cameras || {}, scene: d.scenes || {} }[e.kind];
    if (own && own[entityId]) return c.tx(own[entityId].nameKey);
    return c.tx(e.kind === 'door' ? e.door.nameKey : `entity.kind.${e.kind}`);
  };
  const unlink = (areaId) => `<button type="button" class="btn" ${act('area-unlink', id, areaId)}><span>${t('roomcfg.unlink')}</span></button>`;

  const areaRows = roomConfig.areas.map((areaId) => {
    if (!d.ha.areas[areaId]) {
      return `<li class="tile ed-row is-missing"><span class="ic-box">${icon('alert')}</span>
        <span class="ed-name"><b>${t('area.missing')}</b><small class="mono">${showId(areaId)}</small><small>${t('area.missingHelp')}</small></span>${unlink(areaId)}</li>`;
    }
    const count = found.list.filter((e) => e.area === areaId && e.via !== 'manual').length;
    return `<li class="tile ed-row"><span class="ic-box">${icon('link')}</span>
      <span class="ed-name"><b>${areaName(areaId)}</b><small><span class="mono">${showId(areaId)}</span> · ${tn('roomcfg.entityCount', count)}</small></span>${unlink(areaId)}</li>`;
  }).join('');
  const freeAreas = Object.keys(d.ha.areas).filter((areaId) => !roomConfig.areas.includes(areaId));
  const areaPick = freeAreas.length ? select({
    label: t('roomcfg.addArea'), input: 'area-pick', arg: id,
    options: [{ value: '', label: t('roomcfg.addArea'), selected: true }].concat(freeAreas.map((areaId) => ({ value: areaId, label: `${areaName(areaId)} (${showId(areaId)})` }))),
  }) : '';

  const entityRows = found.list.map((e) => {
    const ename = entityName(e.id);
    const source = e.via === 'manual' ? t('roomcfg.via.manual') : `${areaName(e.area)} · ${t(`roomcfg.via.${e.via}`)}`;
    const control = e.via === 'manual'
      ? `<button type="button" class="btn" ${act('entity-drop', id, e.id)}><span>${t('roomcfg.remove')}</span></button>`
      : toggle({ on: !e.excluded, label: t('roomcfg.show', { name: ename }), action: 'entity-toggle', arg: id, val: e.id });
    return `<li class="tile ed-row ed-wrap${e.excluded ? ' is-dim' : ''}"><span class="ic-box">${icon(e.kind === 'climate' && d.climate[e.id] && d.climate[e.id].kind === 'ac' ? 'snow' : KIND_ICONS[e.kind] || 'chip')}</span>
      <span class="ed-name"><b>${esc(ename)}</b><small>${e.kind === 'scene' ? kindName(t, e.id) : t(`entity.kind.${e.kind}`)} · <span class="mono">${showId(e.id)}</span></small><small>${source}</small></span>${control}
      ${entityOptions(c, e, ename)}</li>`;
  }).join('');
  const missingRows = found.missingEntities.map((entityId) => `<li class="tile ed-row is-missing"><span class="ic-box">${icon('alert')}</span>
    <span class="ed-name"><b>${t('entity.notFound')}</b><small class="mono">${showId(entityId)}</small><small>${t('entity.notFoundHelp')}</small></span>
    <button type="button" class="btn" ${act('entity-drop', id, entityId)}><span>${t('roomcfg.remove')}</span></button></li>`).join('');
  const candidates = Object.keys(d.ha.entities).filter((entityId) => !d.ha.entities[entityId].category && !found.list.some((e) => e.id === entityId));
  const entityPick = candidates.length ? select({
    label: t('roomcfg.addEntity'), input: 'entity-pick', arg: id,
    options: [{ value: '', label: t('roomcfg.addEntity'), selected: true }].concat(candidates.map((entityId) => ({ value: entityId, label: `${esc(entityName(entityId))} (${showId(entityId)})` }))),
  }) : '';
  const shownCount = found.list.filter((e) => !e.excluded).length;
  const confirming = s.confirm === `room:${id}`;

  const head = `<div><p class="kicker">${t('roomcfg.title')}</p><h2 id="sheet-title">${esc(name)}</h2><p class="lead">${floorName(c, floor)}</p></div>`;
  const back = `<button type="button" class="icon-btn sheet-back" aria-label="${t('roomcfg.back')}" ${act('room-back', id)}>${icon('back')}</button>`;
  return sheet(c, head, `<section>${eyebrow(t('roomcfg.basics'))}
      <div class="form-grid"><label class="field"><span>${t('roomcfg.name')}</span>${textInput(t('roomcfg.name'), 'room-label', id, name)}</label>
        <label class="field"><span>${t('roomcfg.floor')}</span>${select({ label: t('roomcfg.floor'), input: 'room-floor', arg: id, options: floorOptions(c, room.floor) })}</label>
        <label class="field"><span>${t('edit.look')}</span>${lookSelect(c, id, name)}</label></div><p class="muted">${t('edit.lookHint')}</p></section>
    <section>${eyebrow(t('roomcfg.areas'), tn('roomcfg.linkedCount', roomConfig.areas.length))}
      <p class="muted">${t('roomcfg.areasHint')}</p><ul class="ed-list">${areaRows}</ul>${areaPick}</section>
    <section>${eyebrow(t('roomcfg.entities'), tn('roomcfg.shownCount', shownCount))}
      <p class="muted">${t('roomcfg.entitiesHint')}${found.filtered ? ` ${tn('roomcfg.filtered', found.filtered)}` : ''}</p>
      <ul class="ed-list">${missingRows}${entityRows}</ul>${entityPick}</section>
    <section>${eyebrow(t('roomcfg.danger'))}
      <button type="button" class="btn btn-danger${confirming ? ' is-armed' : ''}" ${act('room-remove', id)}>${icon('trash')}<span>${t(confirming ? 'roomcfg.removeConfirm' : 'roomcfg.removeRoom')}</span></button>
      <p class="muted">${t('roomcfg.removeHelp')}</p></section>`, { back });
}

/** Child lock settings. They belong to this device and are not part of the configuration. */
function lockSection({ s, t, f }) {
  if (s.tablet && !canEditConfig(s)) { // a paired tablet: the backend's lock, set by a signed-in person
    return `<section>${eyebrow(t('lock.title'), t('common.on'))}<p class="muted">${t('lock.tablet', { n: f.num(s.lock.idle) })}</p>
      <div class="btn-row"><button type="button" class="btn" ${act('lock-now')}>${icon('lock')}<span>${t('lock.now')}</span></button></div></section>`;
  }
  const { lock } = s;
  const choice = (key, values, current, action, label, cls = ' seg-text') => `<p class="field-label">${t(key)}</p>
    ${seg(t(key), values.map((v) => ({ label: label(v), on: current === v, attrs: act(action, String(v)) })), `seg-full${cls}`)}`;
  const pin = lock.method === 'pin' ? `<div class="tile ed-row ed-wrap${lock.pin ? '' : ' is-missing'}"><span class="ic-box">${icon('lock')}</span>
      <span class="ed-name"><b>${t('lock.pin')}</b><small>${t(lock.pin ? 'lock.pinSet' : 'lock.pinMissing')}</small></span>
      <span class="pair-fields"><input type="text" class="input" inputmode="numeric" pattern="[0-9]*" maxlength="${PIN_LENGTH}" value="${esc(s.pinNew || '')}" autocomplete="off" aria-label="${t('lock.pinNew')}" placeholder="${t('lock.pinNew')}" data-input="lock-pin" data-fid="lock-pin:">
        <button type="button" class="btn" ${act('lock-pin-set')}><span>${t('lock.pinSave')}</span></button></span>
      <small>${t('lock.pinForgot')}</small></div>` : '';
  const options = lock.enabled ? `${choice('lock.scope', LOCK_SCOPES, lock.scope, 'lock-scope', (v) => t(`lock.scope.${v}`))}
    ${choice('lock.method', LOCK_METHODS, lock.method, 'lock-method', (v) => t(`lock.method.${v}`))}${pin}
    ${choice('lock.idle', LOCK_IDLE_MINUTES, lock.idle, 'lock-idle', (v) => t('lock.idleValue', { n: f.num(v) }), '')}
    <div class="btn-row"><button type="button" class="btn" ${act('lock-now')}>${icon('lock')}<span>${t('lock.now')}</span></button></div>` : '';
  return `<section>${eyebrow(t('lock.title'), t(lock.enabled ? 'common.on' : 'common.off'))}
    <div class="tile ed-row"><span class="ic-box">${icon('lock')}</span><span class="ed-name"><b>${t('lock.enable')}</b><small>${t('lock.enableHelp')}</small></span>
      ${toggle({ on: lock.enabled, label: t('lock.enable'), action: 'lock-toggle' })}</div>
    ${options}<p class="muted ed-gap">${t('lock.note')}</p></section>`;
}

/** What the browser on this device can do, for checking a real tablet without a console. */
function diagnosticsSection({ s, t, tn, f }) {
  const diag = s.diag;
  if (!diag) return '';
  const rows = [
    [t('diag.browser'), esc(diag.agent)],
    [t('diag.screen'), `${esc(diag.width)} x ${esc(diag.height)}, ${t(`diag.layout.${s.layout}`)}`],
    [t('diag.touch'), t(diag.touch ? 'diag.yes' : 'diag.no')],
  ];
  const failed = diag.checks.filter((check) => !check.ok).length;
  const checks = diag.checks.map((check) => `<li class="${check.ok ? 'is-ok' : 'is-fail'}">${icon(check.ok ? 'check' : 'alert')}<span>${t(`diag.check.${check.id}`)}</span></li>`).join('');
  // The pieces that could not be drawn and the data that could not be read (attempt.js): there is no console to look in.
  const clock = (ms) => { const at = new Date(ms); return f.time(at.getHours(), at.getMinutes()); };
  const broken = !(s.failed && s.failed.length) ? '' : `<h4 class="diag-failed">${t('diag.failed')}</h4><p class="muted">${t('diag.failedHint')}</p>
      <ul class="diag-list is-failed">${s.failed.map((x) => `<li class="is-fail">${icon('alert')}<span><b class="mono">${esc(x.name)}</b> ${esc(x.message)} <small>${tn('diag.failedAt', x.times, { time: clock(x.at) })}</small></span></li>`).join('')}</ul>`;
  return `<section>${eyebrow(t('diag.title'), t(failed ? 'diag.someFail' : 'diag.allPass'))}
    <div class="tile"><dl class="kv">${rows.map(([key, value]) => `<dt>${key}</dt><dd>${value}</dd>`).join('')}</dl>
      <ul class="diag-list">${checks}</ul>${broken}</div></section>`;
}

/** How long ago, or how long: minutes, then hours, then days. */
function lasted(ms, t, f) {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return t('measure.min', { n: f.num(min) });
  return min < 48 * 60 ? t('measure.hours', { n: f.num(Math.floor(min / 60)) }) : t('measure.days', { n: f.num(Math.floor(min / 1440)) });
}

/** What this device measured of itself (measure.js), beside the budgets of docs/device-testing.md. */
function measuredSection({ s, t, f }) {
  const m = s.measured;
  if (!m) return '';
  const time = (ms) => (ms < 1000 ? `${f.num(Math.round(ms / 10) * 10)}\u00a0ms` : `${f.num(ms / 1000, 1)}\u00a0s`);
  const goal = (ms) => (ms < 1000 ? `${f.num(ms)}\u00a0ms` : `${f.num(ms / 1000)}\u00a0s`);
  const at = new Date(m.since.at);
  const two = (n) => String(n).padStart(2, '0');
  const when = `${two(at.getDate())}-${two(at.getMonth() + 1)}-${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}`;
  const rows = [
    ['since', null, lasted(m.since.ms, t, f), t(m.since.renewed ? 'measure.sinceRenewed' : 'measure.sinceAt', { when })],
    ['starts', null, t('measure.times', { n: f.num(m.starts.count) }), t('measure.startsRenewed', { n: f.num(m.starts.renewed) })],
    ['open', m.open.ok, m.open.ms === null ? null : time(m.open.ms), t('measure.openGoal', { goal: goal(m.goal.open), first: goal(m.goal.first) })],
    ['taps', m.taps.ok, m.taps.count ? time(m.taps.usual) : null, t('measure.tapsGoal', { n: f.num(m.taps.count), slow: f.num(m.taps.slow), goal: goal(m.goal.tap) })],
  ];
  if (m.live) {
    rows.push(
      ['shown', m.shown.ok, m.shown.count ? time(m.shown.usual) : null, m.shown.count ? t('measure.shownGoal', { n: f.num(m.shown.count), longest: time(m.shown.longest), goal: goal(m.goal.shown) }) : t('measure.shownNone')],
      ['back', m.back.ok, m.back.count ? time(m.back.longest) : null, m.back.count ? t('measure.backGoal', { n: f.num(m.back.count), goal: goal(m.goal.back) }) : t('measure.backNone')],
    );
  }
  const mark = (ok) => (ok === null ? '<i class="dot is-muted"></i>' : `${icon(ok ? 'check' : 'alert')}<span class="sr-only">${t(ok ? 'measure.ok' : 'measure.slow')}</span>`);
  return `<section>${eyebrow(t('measure.title'))}<div class="tile"><ul class="measured">${rows.map(([key, ok, value, note]) => `<li class="${ok === null ? '' : ok ? 'is-ok' : 'is-fail'}"><span class="mark">${mark(ok)}</span>
      <span class="what"><b>${t(`measure.${key}`)}</b><small>${note}</small></span><strong>${value === null ? t('measure.none') : value}</strong></li>`).join('')}</ul></div></section>`;
}

/** Which build this is: the commit identifies it, the tag says whether it was released. */
function aboutSection({ t }) {
  const channel = ['dev', 'preview', 'stable'].includes(BUILD.channel) ? t(`about.channel.${BUILD.channel}`) : esc(BUILD.channel);
  const commit = BUILD.commit ? `${esc(BUILD.commit)}${BUILD.modified ? `, ${t('about.modified')}` : ''}` : t('about.noCommit');
  return `<section>${eyebrow(t('about.title'))}
    <div class="tile"><p class="about-line"><b>${t('app.title')} ${esc(BUILD.version)}</b> <span class="muted">${channel}</span></p>
      <dl class="kv"><dt>${t('about.commit')}</dt><dd class="mono">${commit}</dd>
        <dt>${t('about.release')}</dt><dd>${BUILD.tag ? t('about.released', { tag: BUILD.tag }) : t('about.unreleased')}</dd>
        <dt>${t('about.built')}</dt><dd>${BUILD.builtOn ? esc(dayFirst(BUILD.builtOn)) : t('about.notBuilt')}</dd></dl></div></section>`;
}

// The settings in three parts. A button elsewhere can open one at a section (main.js, settings).
export const SETTINGS_TABS = ['device', 'household', 'care'];
export const SETTINGS_AT = { ev: 'household', costs: 'household', net: 'household', calendars: 'household', machines: 'household' };

const COST_ICONS = { power: 'bolt', feed: 'sun', gas: 'flame', water: 'drop', fee: 'sun', supply: 'plug', grid: 'uplink', credit: 'shield' };

/** The costs: per item where its amount comes from (Home Assistant, or typed here), and what that says now. */
function costSettings({ s, d, cfg, t, tx, f }) {
  const on = cfg.cards.energy.includes('costs');
  const row = (key) => {
    const use = COST_SLOTS.includes(key);
    const name = tx(`costs.${key}`);
    const at = costAt(cfg, key); // the typed price, or the fixed cost
    const chosen = use ? (at ? 'typed' : cfg.costs.map[key]) : (at.entity || 'typed');
    const list = costChoices(d, key);
    const found = list.find((m) => m.id === chosen);
    const missing = Boolean(chosen) && !['auto', 'typed'].includes(chosen) && !found;
    const options = [
      ...(use ? [{ value: 'auto', label: t('settings.energy.auto') }] : []),
      { value: 'typed', label: t('settings.costs.typed') },
      ...(use ? [{ value: '', label: t('settings.none') }] : []),
      ...list.map((m) => ({ value: m.id, label: `${esc(m.name)} (${showId(m.id)})` })),
      ...(missing ? [{ value: chosen, label: `${showId(chosen)} (${t('entity.notFound')})` }] : []),
    ].map((o) => ({ ...o, selected: o.value === (chosen || '') }));
    const counts = use && found && found.per === null; // a sensor with an amount, not a price
    const notes = [];
    if (!use) notes.push(t(key === 'fee' ? 'costs.feeHelp' : `costs.${key}Help`));
    if (chosen === 'auto') notes.push(t(((d.costs || {}).day || {})[key] ? 'settings.energy.autoHelp' : 'settings.costs.noPrice'));
    else if (chosen === null) notes.push(t('settings.energy.off'));
    else if (use && at) notes.push(t(key === 'feed' ? 'settings.costs.timesFed' : 'settings.costs.timesUse'));
    else if (found && found.value === null) notes.push(t('state.unavailable'));
    else if (found) notes.push(t('settings.costs.now', { amount: `${f.money(found.value, found.currency, found.per || !use ? 5 : 2)} ${tx(`settings.costs.per.${found.per || (use ? costSpan(cfg, key) : at.per)}`)}` }));
    if (counts) notes.push(t(`settings.costs.shownIn.${costSpan(cfg, key)}`));
    const per = (value) => t(`settings.costs.per.${value}`);
    const amount = () => {
      const text = at.amount === null ? '' : String(at.amount).replace('.', s.lang === 'nl' ? ',' : '.');
      return `<input type="text" class="input" inputmode="decimal" maxlength="12" value="${esc(text)}" placeholder="${t(use ? 'settings.costs.price' : 'settings.costs.amount')}" aria-label="${t('settings.costs.amountFor', { name })}" data-input="cost-amount" data-arg="${key}" data-fid="cost-amount:${key}" autocomplete="off">`;
    };
    const period = () => select({ label: t('settings.costs.perFor', { name }), input: 'cost-per', arg: key, options: (key === 'fee' ? FEE_PERIODS : COST_PERIODS).map((p) => ({ value: p, label: per(p), selected: p === (use ? costSpan(cfg, key) : at.per) })) });
    // A price per kWh or m³ follows the meter; a helper whose unit names its period needs no choice either.
    const fields = chosen === 'typed' ? `${amount()}${use ? `<span class="muted">${per(perOf(d, key))}</span>` : period()}` : (counts || (!use && !(found && found.per)) ? period() : '');
    return `<li class="tile ed-row ed-wrap${missing ? ' is-missing' : ''}"><span class="ic-box">${icon(COST_ICONS[key.replace('fixed.', '')])}</span>
      <span class="ed-name"><b>${esc(name)}</b>${notes.map((n) => `<small>${n}</small>`).join('')}</span>
      <span class="ed-source">${select({ label: t('settings.costs.sourceFor', { name }), input: 'cost-from', arg: key, options })}${fields ? `<span class="ed-amount">${fields}</span>` : ''}</span></li>`;
  };
  const part = (keys) => `<ul class="ed-list">${keys.map(row).join('')}</ul>`;
  return `<section id="set-costs">${eyebrow(t('costs.title'), t(on ? 'common.on' : 'common.off'))}
      <div class="tile ed-row"><span class="ic-box">${icon('coins')}</span><span class="ed-name"><b>${t('settings.costs.show')}</b><small>${t('settings.costs.showHelp')}</small></span>
        ${toggle({ on, label: t('settings.costs.show'), action: 'card-toggle', arg: 'costs' })}</div>
      ${on ? `<p class="muted ed-gap">${t('settings.costs.hint')}</p>${part(COST_SLOTS)}
        <p class="muted ed-gap">${t('settings.costs.fixedHint')}</p>${part(COST_KEYS.slice(COST_SLOTS.length))}` : ''}</section>`;
}

function evSettings(c) {
  const { d, cfg, t, tx } = c;
  if (d.live) return '';
  const all = evStats(d, { ev: { map: cfg.ev.map, hide: [] } });
  const evOn = cfg.cards.energy.includes('ev');
  const slots = EV_SLOTS.map((slot) => {
    const name = tx(`ev.slot.${slot}`);
    const mapped = cfg.ev.map[slot];
    const stat = all[slot];
    const state = stat ? evValueText(c, slot, stat) : t('settings.ev.notSet');
    const fits = Object.keys(d.ev.entities).filter((entityId) => EV_ACCEPTS[slot].includes(d.ev.entities[entityId].cls));
    const options = [{ value: '', label: t('settings.none'), selected: !mapped }].concat(fits.map((entityId) => ({ value: entityId, label: `${t(d.ev.entities[entityId].nameKey)} (${showId(entityId)})`, selected: entityId === mapped })));
    if (mapped && !fits.includes(mapped)) options.push({ value: mapped, label: `${showId(mapped)} (${t('entity.notFound')})`, selected: true });
    return `<li class="tile ed-row ed-wrap${stat && stat.error ? ' is-missing' : ''}"><span class="ic-box">${icon(SLOT_ICONS[slot])}</span>
      <span class="ed-name"><b>${esc(name)}</b><small>${state}</small></span>
      ${select({ label: t('settings.ev.entityFor', { name }), input: 'ev-map', arg: slot, options })}
      ${toggle({ on: Boolean(mapped) && !cfg.ev.hide.includes(slot), label: t('settings.ev.showStat', { name }), action: 'ev-stat', arg: slot, disabled: !mapped })}</li>`;
  }).join('');
  return `<section id="set-ev">${eyebrow(t('card.ev'), t(evOn ? 'common.on' : 'common.off'))}
      <div class="tile ed-row"><span class="ic-box">${icon('car')}</span><span class="ed-name"><b>${t('settings.ev.show')}</b><small>${t('settings.ev.showHelp')}</small></span>
        ${toggle({ on: evOn, label: t('settings.ev.show'), action: 'card-toggle', arg: 'ev' })}</div>
      ${evOn ? `<p class="muted ed-gap">${t('settings.ev.hint')}</p><ul class="ed-list">${slots}</ul>` : ''}</section>`;
}

/** Live power on the energy screen: the Energy settings' sensor (auto), none, or one picked here. */
function energySettings({ d, cfg, t, tx }) {
  const sensors = d.energySensors || {};
  const energyRows = ENERGY_SLOTS.map((slot) => {
    const name = tx(`energy.slot.${slot}`);
    const chosen = cfg.energy.map[slot];
    const fits = Object.keys(sensors).filter((id) => ENERGY_ACCEPTS[slot].includes(sensors[id].cls));
    const options = [
      { value: 'auto', label: t('settings.energy.auto'), selected: chosen === 'auto' },
      { value: '', label: t('settings.none'), selected: chosen === null },
    ].concat(fits.map((id) => ({ value: id, label: `${esc(sensors[id].name)} (${showId(id)})`, selected: id === chosen })));
    if (chosen && chosen !== 'auto' && !fits.includes(chosen)) options.push({ value: chosen, label: `${showId(chosen)} (${t('entity.notFound')})`, selected: true });
    const missing = chosen && chosen !== 'auto' && !fits.includes(chosen);
    return `<li class="tile ed-row ed-wrap${missing ? ' is-missing' : ''}"><span class="ic-box">${icon(slot.startsWith('batt') ? 'battery' : (slot === 'solar' ? 'sun' : 'bolt'))}</span>
      <span class="ed-name"><b>${esc(name)}</b><small>${t(chosen === 'auto' ? 'settings.energy.autoHelp' : (chosen === null ? 'settings.energy.off' : 'settings.energy.picked'))}</small></span>
      ${select({ label: t('settings.ev.entityFor', { name }), input: 'energy-map', arg: slot, options })}</li>`;
  }).join('');
  return `<section>${eyebrow(t('settings.energy'))}<p class="muted">${t('settings.energy.hint')}</p><ul class="ed-list">${energyRows}</ul></section>`;
}

function netSettings({ s, d, cfg, t, tx, f }) {
  const sourceRows = NET_SOURCES.map((src) => {
    const on = cfg.net[src];
    const stats = on ? netStats(netModel(d, { net: { unifi: src === 'unifi', zigbee: src === 'zigbee' } }, src, s.site)) : null;
    const status = on ? t('settings.net.connected', { n: f.num(stats.online + stats.offline) }) : t('settings.net.off');
    return `<li class="tile ed-row"><span class="ic-box src-${src}">${icon(src === 'unifi' ? 'router' : 'chip')}</span>
      <span class="ed-name"><b>${t(`net.src.${src}`)}</b><small>${on ? '<i class="dot is-ok"></i> ' : ''}${status}</small></span>
      ${toggle({ on, label: t('settings.net.use', { name: tx(`net.src.${src}`) }), action: 'net-source', arg: src })}</li>`;
  }).join('');
  return `<section id="set-net">${eyebrow(t('settings.net'))}<p class="muted">${t('settings.net.hint')}</p><ul class="ed-list">${sourceRows}</ul>
      ${netSources(cfg).length ? '' : `<p class="menu-note is-warn">${t('settings.net.hidden')}</p>`}</section>`;
}

/**
 * Who the home screen shows; Home Assistant has every person, the household may not want all of them on a shared screen.
 * Hidden people are withheld by the backend, so they are listed from the configuration with their registry name.
 */
function peopleSettings(c) {
  const { d, cfg, t } = c;
  const known = new Set(d.people.map((p) => p.id));
  const hiddenRows = ((cfg.people && cfg.people.hidden) || []).filter((id) => !known.has(id) && id.startsWith('person.'))
    .map((id) => ({ id, nameKey: { text: (d.ha && d.ha.people && d.ha.people[id]) || id.split('.')[1] } }));
  const everyone = d.people.concat(hiddenRows);
  return everyone.length ? `<section>${eyebrow(t('settings.people'))}<p class="muted">${t('settings.people.hint')}</p><ul class="ed-list">${everyone.map((p) => {
    const name = c.tx(p.nameKey);
    return `<li class="tile ed-row"><span class="ic-box">${icon('user')}</span><span class="ed-name"><b>${t(p.nameKey)}</b></span>
      ${toggle({ on: !personHidden(cfg, p.id), label: t('settings.people.show', { name }), action: 'person-toggle', arg: p.id })}</li>`;
  }).join('')}</ul></section>` : '';
}

function backupSettings({ s, t }) {
  const confirming = s.confirm === 'config';
  return `<section>${eyebrow(t('settings.backup'))}<p class="muted">${t('settings.backup.hint')}</p>
      <div class="btn-row"><button type="button" class="btn" ${act('config-export')}><span>${t('settings.backup.export')}</span></button>
        <label class="btn file-btn"><input type="file" class="sr-only" accept="application/json,.json" aria-label="${t('settings.backup.import')}" data-input="config-import" data-fid="config-import:"><span>${t('settings.backup.import')}</span></label>
        <button type="button" class="btn btn-danger${confirming ? ' is-armed' : ''}" ${act('config-reset')}><span>${t(confirming ? 'settings.backup.resetConfirm' : 'settings.backup.reset')}</span></button></div></section>`;
}

// The parts of the configuration (config.js) as somebody knows them.
const PART = {
  floors: 'rooms', rooms: 'rooms', cards: 'cards', cardsSeen: 'cards', places: 'cards', house: 'house', ev: 'ev', energy: 'energy', costs: 'costs', net: 'net', music: 'music',
  entities: 'devices', people: 'people', calendar: 'calendar', machines: 'machines', doorbell: 'bell',
};

/** What the household's settings were before: each until the moment something was changed, and what that was. */
function earlierSettings({ s, t, tx, f }) {
  if (!s.earlier) return '';
  const rows = s.earlier.map(({ revision, until, parts }) => {
    const armed = s.confirm === `earlier:${revision}`;
    const changed = [...new Set((parts || []).map((id) => PART[id] || 'other'))].map((id) => tx(`settings.earlier.${id}`)).join(', ');
    return `<li class="tile ed-row ed-wrap"><span class="ic-box">${icon('clock')}</span>
      <span class="ed-name"><b>${t('settings.earlier.until', { date: f.stamp(new Date(until)) })}</b>${changed ? `<small>${t('settings.earlier.changed', { parts: changed })}</small>` : ''}</span>
      <button type="button" class="btn${armed ? ' is-on' : ''}" ${act('config-back', revision)}><span>${t(armed ? 'settings.earlier.confirm' : 'settings.earlier.back')}</span></button></li>`;
  }).join('');
  return `<section id="set-earlier">${eyebrow(t('settings.earlier'))}<p class="muted">${t('settings.earlier.hint')}</p>
      ${rows ? `<ul class="ed-list">${rows}</ul>` : `<p class="muted ed-gap">${t('settings.earlier.none')}</p>`}</section>`;
}

/** Application settings: this device, the household with its data sources, maintenance. Never a file. */
export function settingsSheet(c) {
  const { s, t } = c;
  const head = `<div><h2 id="sheet-title">${t('settings.title')}</h2><p class="lead">${t('settings.lead')}</p></div>`;
  const device = ['device', () => `<section>${eyebrow(t('settings.look'))}${deviceChoices(c)}</section>`];
  const start = ['start', () => startChoices(c)];
  const night = ['night', () => nightChoices(c)];
  const sound = ['bell-sound', () => bellSound(c)];
  const access = ['access', () => accessSettings(c)];
  const lock = ['lock', () => lockSection(c)];
  const about = [['diagnostics', () => diagnosticsSection(c)], ['measured', () => measuredSection(c)], ['about', () => aboutSection(c)]];
  // A paired tablet keeps its own settings; the household's are changed on a phone.
  if (!canEditConfig(s)) {
    const onPhone = `<section>${eyebrow(t('settings.household'))}<p class="menu-note">${t('settings.householdOnPhone')}</p></section>`;
    return sheet(c, head, pieces(c, 'settings', [device, start, night, sound, access, lock, ['household', () => onPhone], ...about]));
  }
  const rooms = `<section>${eyebrow(t('settings.rooms'))}<p class="muted">${t('settings.rooms.hint')}</p>
      <div class="btn-row"><button type="button" class="btn" ${act('rooms-edit')}>${icon('edit')}<span>${t('settings.rooms.open')}</span></button></div></section>`;
  const tab = SETTINGS_TABS.includes(s.settingsTab) ? s.settingsTab : SETTINGS_TABS[0];
  const tabs = `<div class="sheet-tabs">${seg(t('settings.title'), SETTINGS_TABS.map((id) => ({ label: t(`settings.tab.${id}`), on: id === tab, attrs: act('settings-tab', id) })), 'seg-full')}</div>`;
  const part = {
    device: [device, start, night, sound, lock],
    household: [access, ['rooms', () => rooms], ['people', () => peopleSettings(c)], ['calendars', () => calendarSettings(c)], ['evening', () => eveningSettings(c)], ['machines', () => machineSettings(c)], ['scenes', () => sceneSettings(c)],
      ['helpers', () => helperSettings(c)], ['bell', () => bellSettings(c)],
      ['ev', () => evSettings(c)], ['energy', () => energySettings(c)], ['costs', () => costSettings(c)], ['network', () => netSettings(c)], ['music', () => musicSettings(c)]],
    care: [['earlier', () => earlierSettings(c)], ['backup', () => backupSettings(c)], ...about],
  }[tab];
  return sheet(c, head, `${tabs}${pieces(c, 'settings', part)}`, { cls: ' has-tabs' });
}
