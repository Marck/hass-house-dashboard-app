// Screen A: room detail sheet.
import { icon } from '../icons.js';
import { esc } from '../util.js';
import { roomSummary, lightState, acPhase, readOnlyEntity, ignoredOffline } from '../model.js';
import { dayLine, thermoScale } from '../charts.js';
import { act, toggle, seg, eyebrow, roomName, floorName, showId, canEditConfig, sheetBar, dataState, pieces } from './parts.js';
import { roomMusic } from './music.js';
import { roomScenes } from './scenes.js';

const MODE_ICONS = { auto: 'auto', heat_cool: 'auto', cool: 'snow', dry: 'drop', heat: 'flame', fan: 'fan' };
const DEMO_MODES = ['auto', 'cool', 'dry', 'heat', 'fan'];
const FANS = ['auto', 'low', 'medium', 'high'];
const PRESETS = ['night', 'quiet', 'turbo', 'swing'];
const TONES = { heating: 'orange', cooling: 'blue', reached: 'teal', off: 'off', on: 'orange', auto: 'teal', dry: 'teal', fan: 'teal' };

/** Entity ids start with their kind, as Home Assistant entity ids start with their domain. */
const kindOf = (entityId) => entityId.split(/[._]/)[0];

/** Shown in place of a configured entity that Home Assistant does not have. */
const missingTile = ({ t }, entityId, cls) => `<div class="tile ${cls} is-missing"><span class="ic-box">${icon('alert')}</span>
  <b>${t('entity.notFound')}</b><small class="mono">${showId(entityId)}</small></div>`;

/** Text under a climate title, for example "Heating, 5.0° to go". */
export function climateStatus({ t, f }, unit) {
  if (unit.unavailable) return t('state.unavailable');
  if (unit.on && unit.range) return t('climate.range', { low: f.temp(unit.range[0]), high: f.temp(unit.range[1]) });
  const phase = acPhase(unit);
  const known = Number.isFinite(unit.target) && Number.isFinite(unit.current);
  if ((phase === 'heating' || phase === 'cooling') && known) return t(`ac.status.${phase}`, { delta: f.temp(Math.abs(unit.target - unit.current)) });
  if (phase === 'heating' || phase === 'cooling') return t('ac.status.on');
  return t(`ac.status.${phase}`);
}

/**
 * The number you set is the big one, the temperature now is beside it. Without one target (no setpoint, or a
 * range that is kept) the temperature now is all there is.
 */
function climateRead({ t, f }, unit) {
  const now = Number.isFinite(unit.current);
  if (unit.settable === false || !Number.isFinite(unit.target) || (unit.on && unit.range)) {
    return now ? `<div class="climate-read"><p><small>${t('common.now')}</small><span class="big">${f.num(unit.current, 1)}<sup>°</sup></span></p></div>` : '';
  }
  return `<div class="climate-read${unit.on ? '' : ' is-off'}"><p><small>${t('climate.target')}</small><span class="big">${f.num(unit.target, 1)}<sup>°</sup></span></p>
      ${now ? `<p class="climate-now">${t('climate.now', { temp: f.temp(unit.current) })}</p>` : ''}</div>`;
}

/** The parts of a climate card that change while the target slider is dragged. */
export function climateVisual(c, id) {
  const { d, t, f } = c;
  const unit = d.climate[id];
  const air = unit.on ? '<path class="ac-air a1" d="M38,74h184l8,14H30z"/><path class="ac-air a2" d="M30,92h200l8,14H22z"/><path class="ac-air a3" d="M22,110h216l8,14H14z"/>' : '';
  const art = unit.kind === 'ac' ? `<svg class="ac-unit" viewBox="0 0 260 128" aria-hidden="true" focusable="false">
      <rect class="ac-body" x="10" y="6" width="240" height="62" rx="14"/><path class="ac-vent" d="M30,56h200"/>
      <text class="ac-display" x="130" y="40" text-anchor="middle">${unit.on ? f.temp(unit.target, 0) : ''}</text>
      <circle class="ac-led" cx="226" cy="22" r="3"/>${air}</svg>` : '';
  return `${art}${climateRead(c, unit)}
    ${Number.isFinite(unit.current) && Number.isFinite(unit.target) ? thermoScale(unit, f, t('climate.now', { temp: f.temp(unit.current) }), esc(id)) : ''}`;
}

/**
 * Target temperature control, the same for air conditioning and heating. Without a target (an air conditioner
 * that only blows, a heater that is off) there is nothing to slide: it says so, unless the unit is away.
 */
function targetControl(c, id, noTarget) {
  const { d, t, tx, f } = c;
  const unit = d.climate[id];
  if (unit.settable === false || !Number.isFinite(unit.target)) return `${climateRead(c, unit)}${unit.unavailable ? '' : `<p class="muted">${t(noTarget)}</p>`}`;
  return `<div class="ac-live">
      <div class="climate-visual" data-bind="climate-visual:${esc(id)}">${climateVisual(c, id)}</div>
      <input type="range" class="range thermo-input" min="${unit.min}" max="${unit.max}" step="${unit.step}" value="${unit.target}"
        aria-label="${t('climate.targetFor', { name: tx(unit.nameKey) })}" aria-valuetext="${f.temp(unit.target)}" data-input="climate-target" data-arg="${esc(id)}" data-fid="climate-target:${esc(id)}">
    </div>`;
}

function heatingCard(c, id) {
  const { d, t } = c;
  const unit = d.climate[id];
  const phase = acPhase(unit);
  const tone = TONES[phase];
  const name = t(unit.nameKey);
  const head = `<header class="climate-head"><span class="ic-box">${icon(phase === 'heating' || phase === 'on' ? 'flame' : 'radiator')}</span>
      <div><h4>${name}</h4><p data-bind="climate-status:${esc(id)}">${climateStatus(c, unit)}</p></div>
      ${toggle({ on: unit.on, label: name, action: 'climate', arg: id, tone: 'orange' })}</header>`;
  return `<article class="tile climate tone-${tone}">${head}${targetControl(c, id, 'climate.noTarget')}</article>`;
}

function acCard(c, id) {
  const { d, t } = c;
  const ac = d.climate[id];
  const tone = TONES[acPhase(ac)];
  const name = t(ac.nameKey);
  const fans = ac.fans || FANS; // live: only what the device has
  const presets = PRESETS.filter((p) => p in ac.presets);
  return `<article class="tile climate ac tone-${tone}">
    <header class="climate-head"><span class="ic-box">${icon((ac.on && MODE_ICONS[ac.mode]) || 'ac')}</span>
      <div><h4>${name}</h4><p data-bind="climate-status:${esc(id)}">${climateStatus(c, ac)}</p></div>
      ${toggle({ on: ac.on, label: name, action: 'climate', arg: id, tone: tone === 'off' ? 'teal' : tone })}</header>
    <div class="climate-body"><div>${targetControl(c, id, 'climate.noTargetNow')}</div><div>
    ${seg(t('ac.mode'), (ac.modes || DEMO_MODES).filter((m) => MODE_ICONS[m]).map((m) => ({ label: t(`ac.mode.${m}`), icon: MODE_ICONS[m], on: ac.on && ac.mode === m, attrs: act('ac-mode', id, m) })), 'seg-full seg-stack')}
    ${fans.length ? seg(t('ac.fan'), fans.map((v) => ({ label: FANS.includes(v) ? t(`ac.fan.${v}`) : esc(v), on: ac.fan === v, attrs: act('ac-fan', id, v) })), 'seg-full') : ''}
    ${presets.length ? `<div class="presets" role="group" aria-label="${t('ac.presets')}">${presets.map((p) => `<button type="button" class="btn${ac.presets[p] ? ' is-on' : ''}" aria-pressed="${ac.presets[p]}" ${act('ac-preset', id, p)}><span>${t(`ac.preset.${p}`)}</span></button>`).join('')}</div>` : ''}</div></div>
  </article>`;
}

function climateSection(c, id, missing) {
  const { d, t } = c;
  const units = d.rooms[id].climate;
  if (!units.length && !missing.length) return '';
  const acOn = units.map((cid) => d.climate[cid]).find((unit) => unit.kind === 'ac' && unit.on);
  const cards = units.map((cid) => (d.climate[cid].kind === 'ac' ? acCard(c, cid) : heatingCard(c, cid))).join('');
  // An air conditioner has more to set than a heater: every card gets the full width then, as does a single one.
  const wide = units.length + missing.length === 1 || units.some((cid) => d.climate[cid].kind === 'ac');
  return `<section>${eyebrow(t('room.climate'), acOn ? t(`room.climateNote.${acPhase(acOn)}`) : '')}
    <div class="climate-grid${wide ? ' is-wide' : ''}">${cards}${missing.map((eid) => missingTile(c, eid, 'climate')).join('')}</div></section>`;
}

/** A read-only entity: the same tile, but not a button, with a lock where a control would be. */
const lockedTile = ({ t }, ic, nameKey, stateText, cls) => `<div class="tile ${cls} is-locked"><span class="ic-box">${icon(ic)}</span>
  <b>${t(nameKey)}</b><small>${stateText} · ${icon('lock')}<span>${t('entity.readOnly')}</span></small></div>`;

/**
 * Tiles of one section, with the entities of a device that has more than one
 * here under that device's name (shorter tile names: the heading says the rest).
 * tile(id, nameKey) draws one tile; nameKey is null for the entity's own name.
 */
function byDevice({ d, t }, ids, tile) {
  const devOf = (eid) => {
    const e = d.ha.entities[eid];
    return e && e.device && d.ha.devices[e.device] ? e.device : null;
  };
  const count = {};
  ids.forEach((eid) => { const dev = devOf(eid); if (dev) count[dev] = (count[dev] || 0) + 1; });
  const loose = ids.filter((eid) => !(count[devOf(eid)] > 1));
  const groups = [...new Set(ids.map(devOf).filter((dev) => count[dev] > 1))];
  return loose.map((eid) => tile(eid, null)).join('') + groups.map((dev) => `<li class="tile-group"><h4>${t(d.ha.devices[dev].nameKey)}</h4></li>${ids.filter((eid) => devOf(eid) === dev)
    .map((eid) => tile(eid, d.ha.entities[eid].short ? { text: d.ha.entities[eid].short } : null)).join('')}`).join('');
}

/** A switch or socket, read-only or not. */
function switchTile(c, sw, short) {
  const { d, t } = c;
  const item = d.switches[sw];
  const name = short || item.nameKey;
  if (readOnlyEntity(d, sw)) return `<li>${lockedTile(c, 'power', name, `${t(item.on ? 'common.on' : 'common.off')} · ${t(item.noteKey)}`, `light${item.on ? ' is-on' : ' is-off'}`)}</li>`;
  return `<li><button type="button" class="tile light${item.on ? ' is-on' : ' is-off'}" role="switch" aria-checked="${item.on}" ${act('switch', sw)}>
      <span class="ic-box">${icon('power')}</span><b>${t(name)}</b><small>${t(item.on ? 'common.on' : 'common.off')} · ${t(item.noteKey)}</small></button></li>`;
}

/** The room's switches that power its lights: shown with the lights, where their effect is. */
const feedersOf = (d, room) => room.switches.filter((sw) => room.lights.some((lid) => d.lights[lid].feed === sw));

/** The brightness of a lamp that can dim. Moving it switches a lamp on that is off. */
function dimmer(c, lid, name, state) {
  const { brightness, dims } = c.d.lights[lid];
  if (!dims || state === 'unavailable') return '';
  return `<div class="dimmer"><input type="range" class="range" min="1" max="100" step="1" value="${brightness || 1}" aria-label="${c.t('light.brightness', { name })}" aria-valuetext="${brightness ? c.f.pct(brightness) : c.t('light.state.off')}" data-input="dim" data-arg="${esc(lid)}" data-fid="dim:${esc(lid)}"></div>`;
}

function lightsSection(c, id, sum, missing) {
  const { d, t, tx, f } = c;
  const room = d.rooms[id];
  if (!room.lights.length && !missing.length) return '';
  const cards = byDevice(c, room.lights, (lid, short) => {
    const state = lightState(d, lid);
    const name = short || d.lights[lid].nameKey;
    const quiet = state === 'unavailable' && ignoredOffline(d, lid) ? ' is-quiet' : '';
    if (readOnlyEntity(d, lid)) return `<li>${lockedTile(c, 'bulb', name, t(`light.state.${state}`), `light is-${state}${quiet}`)}</li>`;
    const slider = dimmer(c, lid, tx(name), state);
    return `<li${slider ? ' class="light-cell"' : ''}><button type="button" class="tile light is-${state}${quiet}" aria-pressed="${state === 'on'}"${state === 'unavailable' ? ' aria-disabled="true"' : ''} ${act('light', lid)}>
      <span class="ic-box">${icon('bulb')}</span><b>${t(name)}</b><small>${t(`light.state.${state}`)}${slider ? `<span data-bind="dim:${esc(lid)}">${d.lights[lid].brightness ? ` · ${f.pct(d.lights[lid].brightness)}` : ''}</span>` : ''}</small></button>${slider}</li>`;
  });
  const feeds = [...new Set(room.lights.map((lid) => d.lights[lid].feed).filter((sw) => sw && !d.switches[sw].on))];
  const banner = feeds.map((sw) => `<div class="banner is-warn" role="status"><p>${t('room.switchOff', { name: tx(d.switches[sw].nameKey) })}</p>
    ${readOnlyEntity(d, sw) ? '' : `<button type="button" class="btn btn-gold" ${act('power-on', sw)}><span>${t('room.powerOn')}</span></button>`}</div>`).join('');
  const master = room.lights.length ? `<span class="eyebrow-ctl">${t(sum.unavailable ? 'room.lightsCountOff' : 'room.lightsCount', { on: f.num(sum.on), total: f.num(sum.total), off: f.num(sum.unavailable) })}
    ${toggle({ on: sum.on > 0, label: t('room.allLights'), action: 'lights-all', arg: id, disabled: sum.available === 0, tone: 'amber' })}</span>` : '';
  return `<section>${eyebrow(t('room.lights'), master)}${banner}<ul class="light-grid">${feedersOf(d, room).map((sw) => switchTile(c, sw)).join('')}${cards}${missing.map((eid) => `<li>${missingTile(c, eid, 'light')}</li>`).join('')}</ul></section>`;
}

/** The air in this room now, with its last 24 hours where Home Assistant keeps them. Only the temperature, without a line, is in the sheet's head already. */
function airSection({ d, t, f }, id) {
  const lines = d.airLines || {};
  const air = d.rooms[id].air || [];
  if (!air.some(({ id: sensor, kind }) => lines[sensor] || kind !== 'temp')) return '';
  const say = { temp: (v) => f.unit(v, '°C', 1), humidity: (v) => f.pct(v), co2: (v) => f.unit(v, 'ppm') };
  const least = { temp: 2, humidity: 10, co2: 200 }; // a smaller change than this is not drawn as a mountain
  const at = (line, i) => {
    const time = new Date(line.from + i * line.step);
    return f.time(time.getHours(), time.getMinutes());
  };
  return `<section>${eyebrow(t('air.title'), air.some(({ id: sensor }) => lines[sensor]) ? t('air.day') : '')}<div class="air">${air.map(({ id: sensor, kind, value }) => {
    const line = lines[sensor];
    const known = line ? line.values.filter((v) => v !== null) : [];
    const [lo, hi] = [Math.min(...known), Math.max(...known)];
    const range = known.length ? t('air.range', { lo: say[kind](lo), loAt: at(line, line.values.indexOf(lo)), hi: say[kind](hi), hiAt: at(line, line.values.indexOf(hi)) }) : '';
    return `<div class="tile air-row"><header><b>${t(`air.${kind}`)}</b><span>${say[kind](value)}</span></header>
      ${known.length ? dayLine(line.values, { label: `${t(`air.${kind}`)}: ${range}`, least: least[kind] }) : ''}
      ${range ? `<small>${range}</small>` : ''}${kind === 'co2' && value > 1200 ? `<small class="is-warn">${t('air.stale')}</small>` : ''}</div>`;
  }).join('')}</div></section>`;
}

function motionSection({ d, t }, id) {
  const room = d.rooms[id];
  if (!room.history) return '';
  const slots = room.history.map((v) => `<i class="${v ? 'is-on' : ''}"></i>`).join('');
  const active = room.history.filter(Boolean).length;
  return `<section>${eyebrow(t('room.motion'), t('room.last3h'))}
    <div class="tile timeline"><header><b>${t('room.presence')}</b><span class="is-purple">${t(`room.motion.${room.motion || 'none'}`)}</span></header>
      <div class="slots" role="img" aria-label="${t('room.timelineLabel', { n: active })}">${slots}</div>
      <footer><span>${t('room.ago3h')}</span><span>${t('room.ago90m')}</span><span>${t('common.now')}</span></footer></div></section>`;
}

function powerSection(c, id, missing) {
  const { d, t } = c;
  const room = d.rooms[id];
  const own = room.switches.filter((sw) => !feedersOf(d, room).includes(sw));
  if (!own.length && !missing.length) return '';
  const cards = byDevice(c, own, (sw, short) => switchTile(c, sw, short));
  return `<section>${eyebrow(t('room.power'), t('room.powerSub'))}<ul class="light-grid">${cards}${missing.map((eid) => `<li>${missingTile(c, eid, 'light')}</li>`).join('')}</ul></section>`;
}

// Snapshots, refreshed by main.js (CAMERA_REFRESH_MS) while they are on screen.
export const CAMERA_WIDTH = 640;
const CAMERA_STATES = ['idle', 'recording', 'streaming'];

/** The room's cameras: a snapshot each, or "camera off" when it has none. */
function cameraSection(c, id) {
  const { s, d, t } = c;
  const ids = (d.rooms[id].cameras || []).filter((cid) => d.cameras && d.cameras[cid]);
  if (!ids.length) return '';
  const cards = ids.map((cid) => {
    const cam = d.cameras[cid];
    const on = CAMERA_STATES.includes(cam.state);
    const img = on ? `<img data-cam="${esc(cid)}" src="/api/ha/camera/${esc(cid)}?w=${CAMERA_WIDTH}&amp;t=${s.camTick || 0}" alt="${t(cam.nameKey)}" width="640" height="360" decoding="async">` : '';
    return `<li class="cam"><div class="cam-frame${on ? '' : ' is-off'}">${img}<span class="cam-off">${icon('camera')}${t('camera.off')}</span></div>
      <b>${t(cam.nameKey)}</b><small>${t(`camera.state.${on ? cam.state : 'unavailable'}`)}</small></li>`;
  }).join('');
  return `<section>${eyebrow(t('room.cameras'))}<ul class="cam-grid">${cards}</ul></section>`;
}

/** Problems with the room's configuration that have no section of their own. */
function configBanners(c, id, others) {
  const { d, t } = c;
  const open = canEditConfig(c.s) ? `<button type="button" class="btn" ${act('room-config', id)}>${icon('gear')}<span>${t('roomcfg.open')}</span></button>` : '';
  const areas = d.rooms[id].missingAreas.map((areaId) => `<div class="banner is-warn" role="status"><span class="ic-box">${icon('alert')}</span>
    <p><b>${t('area.missing')}</b><small class="mono">${showId(areaId)}</small></p>${open}</div>`);
  const entities = others.map((eid) => `<div class="banner is-warn" role="status"><span class="ic-box">${icon('alert')}</span>
    <p><b>${t('entity.notFound')}</b><small class="mono">${showId(eid)}</small></p>${open}</div>`);
  return areas.concat(entities).join('');
}

export function roomSheet(c, id) {
  const { d, t, tn, f } = c;
  const room = d.rooms[id];
  const sum = roomSummary(d, id);
  const floor = d.floors.find((fl) => fl.id === room.floor);
  const sub = [floorName(c, floor)];
  if (room.temp !== undefined) sub.push(f.unit(room.temp, '°C'));
  if (room.motion) sub.push(t(`room.motion.${room.motion}`));

  const chips = [];
  if (room.motion === 'now') chips.push(`<span class="chip is-purple">${icon('walk')}${t('common.now')}</span>`);
  if (sum.unavailable) chips.push(`<span class="chip is-amber">${icon('alert')}${tn('room.offline', sum.unavailable)}</span>`);
  if (room.door) chips.push(`<span class="chip">${icon('door')}${t(room.door.nameKey)} <b class="${room.door.unknown ? '' : room.door.open ? 'is-blue' : 'is-teal'}">${t(room.door.unknown ? 'door.unknown' : room.door.open ? 'door.open' : 'door.closed')}</b>${Number.isFinite(room.door.battery) ? `<span class="chip-sep">${icon('battery')}${f.pct(room.door.battery)}</span>` : ''}</span>`);

  const missing = (kind) => room.missingEntities.filter((eid) => kindOf(eid) === kind);
  const others = room.missingEntities.filter((eid) => !['light', 'switch', 'climate'].includes(kindOf(eid)));
  const body = pieces(c, 'room', [
    ['camera', () => cameraSection(c, id)],
    ['climate', () => climateSection(c, id, missing('climate'))],
    ['lights', () => lightsSection(c, id, sum, missing('light'))],
    ['scenes', () => roomScenes(c, id)],
    ['music', () => roomMusic(c, id)],
    ['air', () => airSection(c, id)],
    ['motion', () => motionSection(c, id)],
    ['switches', () => powerSection(c, id, missing('switch'))],
  ]);

  return `<div class="sheet-backdrop" data-action="close-sheet"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-scroll="sheet">
      ${sheetBar(c, 'close-sheet')}
      <header class="sheet-head">
        <div><h2 id="sheet-title">${roomName(c, id)}</h2><p class="lead">${sub.join(', ')}</p></div>
        <svg class="sheet-tile" viewBox="0 0 200 120" aria-hidden="true" focusable="false">
          <path class="tile-side" d="M10,58l90,46 90-46v12l-90,46-90-46z"/><path class="tile-top" d="M100,12l90,46-90,46-90-46z"/>
          ${room.motion ? '<ellipse class="tile-ring" cx="100" cy="58" rx="44" ry="22"/><ellipse class="tile-ring is-inner" cx="100" cy="58" rx="26" ry="13"/>' : ''}</svg>
      </header>
      ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}
      ${configBanners(c, id, others)}
      ${body || `<p class="plan-empty">${t(c.cfg.rooms[id] && c.cfg.rooms[id].areas.length ? 'room.noDevices' : 'room.empty')}</p>`}
      <footer class="sheet-foot">${dataState(c)}
        <span class="btn-row">${canEditConfig(c.s) ? `<button type="button" class="btn" ${act('room-config', id)}>${icon('gear')}<span>${t('roomcfg.open')}</span></button>` : ''}</span></footer>
    </div>`;
}
