// Screen D: whole-home overview.
import { weekCard } from './calendar.js';
import { HOME_PLACES, personHidden, homePlace, planBeside } from '../config.js';
import { icon } from '../icons.js';
import { homeSummary, lightState, roomSummary, outsideLights, shownFloor } from '../model.js';
import { floorplan, roomStatusText } from '../art/floorplan.js';
import { sunArc } from '../charts.js';
import { act, seg, select, toggle, cardGrid, cardHead, roomName, roomNameRaw, floorName, canEditConfig, pageTitle, weatherText, piece } from './parts.js';
import { planEditor } from './editor.js';
import { musicCard } from './music.js';
import { homeScenes } from './scenes.js';
import { householdOpen, needsHousehold } from './tablet.js';

function roomList(c, floor) {
  const { d, t, f } = c;
  if (!floor.rooms.length) return `<p class="plan-empty">${t('plan.empty')}</p>`;
  const items = floor.rooms.map((id) => {
    const room = d.rooms[id];
    const sum = roomSummary(d, id);
    const status = roomStatusText(c, id);
    return `<li><button type="button" class="room-row${sum.attention ? ' is-attn' : ''}" ${act('room', id)}>
      <span class="ic-box">${icon(room.icon)}</span>
      <span class="room-row-main"><b>${roomName(c, id)}</b><small>${status.length ? status.join(' · ') : t('room.quiet')}</small></span>
      ${room.temp === undefined ? '' : `<span class="room-row-temp">${f.temp(room.temp, 0)}</span>`}${icon('chevron')}</button></li>`;
  }).join('');
  return `<ul class="room-list" aria-label="${t('plan.rooms')}">${items}</ul>`;
}

// The door swatch only in a house with door sensors.
const legend = ({ t }, doors) => `<ul class="legend" aria-label="${t('legend.title')}">
  <li><i class="swatch"></i>${t('legend.quiet')}</li>
  <li><i class="swatch is-lit"></i>${t('legend.light')}</li>
  <li><i class="swatch is-attn"></i>${t('legend.attention')}</li>
  <li><i class="swatch is-motion"></i>${t('legend.motion')}</li>
  ${doors ? `<li><i class="swatch is-door"></i>${t('legend.door')}</li>` : ''}
</ul>`;

/** What is on now, in words; its control says what a tap does (design review F6). */
const STATE_TEXT = { on: 'common.on', off: 'common.off', unavailable: 'light.state.unavailable' };
const stateRow = (t, ic, name, state, control = '') => `<li>${icon(ic)}<span>${name} <b>${t(STATE_TEXT[state])}</b></span>${control}</li>`;

function lightsCard(c) {
  const { d, t, tn, f } = c;
  const sum = homeSummary(d);
  const turnOff = (scene, key) => `<button type="button" class="btn" aria-label="${t(key)}" ${act('scene', scene)}><span>${t('home.btn.turnOff')}</span></button>`;
  // Only what the house has; "off everywhere" only when every lamp says so.
  const climate = (ic, name, state, scene, key) => (state ? stateRow(t, ic, t(name), state, state === 'on' ? turnOff(scene, key) : '') : '');
  const rows = climate('snow', 'home.ac', sum.ac, 'ac-off', 'home.btn.acOff') + climate('radiator', 'home.heating', sum.heating, 'heating-off', 'home.btn.heatingOff');
  const scenes = homeScenes(c);
  if (!sum.lights && !rows && !scenes) return '';
  const quiet = sum.unreachable ? tn('home.unreachable', sum.unreachable) : t('home.lights.none');
  return `<section class="card mini">
    ${cardHead('bulb', t('home.lights.title'))}
    ${sum.lights ? `<p class="stat"><b>${f.num(sum.lightsOn)}</b> ${tn('home.lights.count', sum.lightsOn)}</p>
    <p class="muted">${sum.lightsOn ? t('home.lights.some') : quiet}</p>` : ''}
    ${rows ? `<ul class="state-list">${rows}</ul>` : ''}
    ${sum.lights ? `<div class="btn-row">
      <button type="button" class="btn btn-solid" ${act('scene', 'all-off')}>${icon('power')}<span>${t('home.btn.allOff')}</span></button>
      ${outsideLights(d).length ? `<button type="button" class="btn btn-gold" ${act('scene', 'evening')}>${icon('sun')}<span>${t('home.btn.evening')}</span></button>` : ''}
    </div>` : ''}
    ${scenes}
  </section>`;
}

function irrigationCard({ d, t, tx, f }) {
  const irr = d.irrigation;
  const zones = irr.zones.map((z) => {
    const running = irr.running === z.id;
    const name = t(z.nameKey);
    return `<li class="${running ? 'is-running' : ''}"><span>${name}</span><small>${running ? t('irr.running') : t('irr.minutes', { n: f.num(z.minutes) })}</small>
      <button type="button" class="icon-btn is-small" aria-label="${t(running ? 'irr.stop' : 'irr.start', { zone: tx(z.nameKey) })}" aria-pressed="${running}" ${act('zone', z.id)}>${icon(running ? 'stop' : 'play')}</button></li>`;
  }).join('');
  return `<section class="card mini">
    ${cardHead('drop', t('irr.title'))}
    <p class="stat"><b>${f.pct(irr.moisture)}</b> ${t('irr.moisture')}</p>
    <ul class="zone-list">${zones}</ul>
    <p class="muted">${t('irr.last', { time: f.time(irr.lastWatered.h, irr.lastWatered.m) })}</p>
  </section>`;
}

function tonightCard({ d, t, tx, rich, f }) {
  const night = d.tonight;
  const hours = (at) => at.h + at.m / 60;
  const rise = night.sunrise ? hours(night.sunrise) : 7;
  const lamps = outsideLights(d);
  const states = lamps.map((id) => (d.lights[id] ? lightState(d, id) : 'unavailable'));
  const known = states.some((state) => state !== 'unavailable');
  const outside = !d.live ? (night.outside ? 'on' : 'off') : states.includes('on') ? 'on' : known ? 'off' : 'unavailable';
  const sun = night.sunset ? rich('tonight.sun', { time: f.time(night.sunset.h, night.sunset.m) }) : '';
  const lit = lamps.length ? rich('tonight.outside', { state: tx(STATE_TEXT[outside]) }) : '';
  const battery = d.energy && d.energy.battery && d.energy.battery.soc !== null ? d.energy.battery : null;
  if (d.live && !sun && !lit && !battery) return ''; // nothing to say about tonight
  return `<section class="card mini">
    ${cardHead('sun', t('tonight.title'))}
    ${night.sunset ? sunArc((hours(d.now) - rise) / (hours(night.sunset) - rise)) : ''}
    ${sun || lit ? `<p class="note-line">${icon('sunset')}<span>${sun} ${lit}</span></p>` : ''}
    ${battery ? `<p class="note-line">${icon('battery')}<span>${rich('tonight.battery', { pct: f.pct(battery.soc) })}</span></p>` : ''}
    ${lamps.length ? `<div class="btn-row">
      <button type="button" class="btn" ${act('scene', 'outside-on')}><span>${t('tonight.btn.on')}</span></button>
      <button type="button" class="btn" ${act('scene', 'outside-off')}><span>${t('tonight.btn.off')}</span></button>
    </div>` : ''}
    ${d.live ? '' : `<ul class="state-list">${stateRow(t, 'bulb', t('tonight.string'), night.stringLights ? 'on' : 'off', toggle({ on: night.stringLights, label: t('tonight.string'), action: 'scene', arg: 'string-lights', tone: 'amber' }))}</ul>`}
  </section>`;
}

const HOME_CARDS = { week: weekCard, lights: lightsCard, music: musicCard, irrigation: irrigationCard, tonight: tonightCard };

/** The title, how the house is, who is home and what needs a look. */
function homeHead(c) {
  const { s, d, t, tn, f } = c;
  const sum = homeSummary(d);
  // Doors are mentioned only in a house with door sensors.
  const hasDoors = sum.doors.length > 0;
  const lead = [];
  if (sum.doorsOpen.length) lead.push(tn('home.doors', sum.doorsOpen.length));
  else if (hasDoors && !sum.doorsUnknown.length) lead.push(t('home.doors.none'));
  if (sum.doorsUnknown.length) lead.push(tn('home.doorsUnknown', sum.doorsUnknown.length));
  if (sum.motionNow.length) lead.push(t('home.motion', { room: roomNameRaw(c, sum.motionNow[sum.motionNow.length - 1]) }));
  if (sum.unreachable) lead.push(tn('home.unreachable', sum.unreachable));
  if (!lead.length) lead.push(t('home.calm'));

  // A live person shows their zone only; the demo also shows a phone battery.
  // A picture only for an id the backend could serve; the icon stays behind it while it loads, and shows when it does not come.
  const face = (p) => (p.picture && /^person\.[a-z0-9_]+$/.test(p.id) && !(s.facesGone || []).includes(p.id) ? `<img src="/api/ha/avatar/${p.id}" alt="" width="48" height="48" decoding="async">` : '');
  const people = d.people.filter((p) => !personHidden(c.cfg, p.id)).map((p) => `<li class="person"><span class="avatar">${icon('user')}${face(p)}<i class="dot is-${p.state}"></i></span>
    <span class="person-main"><b>${t(p.nameKey)}</b><small>${p.zoneKey ? t(p.zoneKey) : t(`person.state.${p.state}`)}</small></span>
    ${s.layout !== 'phone' && Number.isFinite(p.battery) ? `<span class="person-batt">${t('person.battery', { pct: f.pct(p.battery) })}</span>` : ''}</li>`).join('');

  const openId = sum.doorsOpen[0];
  const doorGlyphs = sum.doors.map((id) => `<i class="door-glyph${d.rooms[id].door.open ? ' is-open' : ''}"></i>`).join('');
  const doorChip = !hasDoors || (!openId && sum.doorsUnknown.length) ? '' : openId
    ? `<button type="button" class="chip chip-btn is-door" ${act('room', openId)}><span class="door-glyphs">${doorGlyphs}</span>${t('home.doorOpen', { room: roomNameRaw(c, openId) })}</button>`
    : `<span class="chip"><span class="door-glyphs">${doorGlyphs}</span>${t('home.doorsClosed')}</span>`;
  const cam = d.camera;
  // The camera chip belongs to a room; it goes away when that room is removed.
  const camChip = d.rooms[cam.roomId]
    ? `<button type="button" class="chip chip-btn" ${act('room', cam.roomId)}>${icon('camera')}<span>${roomName(c, cam.roomId)} <b class="is-purple">${t(cam.eventKey)} ${f.time(cam.at.h, cam.at.m)}</b></span></button>` : '';
  const phone = s.layout === 'phone';
  const landscape = s.layout === 'landscape';
  const household = (d.live && needsHousehold(s) && s.tablet && s.tablet.pins && s.tablet.pins.household
    ? `<button type="button" class="chip chip-btn" ${act('household-pin')}>${icon('user')}<span>${t('household.peopleChip')}</span></button>` : '') + householdOpen(c);
  const weather = weatherText(c);
  const battery = !d.live && d.energy.battery && d.energy.battery.soc !== null ? `${t('home.battery')} <b>${f.pct(d.energy.battery.soc)}</b>` : '';
  const guard = d.live ? '' : `${t('guard.label')} <b>${t(d.guardKey)}</b>`;
  const chip = (body, dot = '') => (body ? `<span class="chip">${dot}${body}</span>` : '');
  const [climate, guarded] = [chip(weather) + chip(battery), chip(guard, '<i class="dot is-warn"></i>')];
  let chips = `${household}${climate}${doorChip}${camChip}${guarded}`;
  let facts = '';
  if (phone || landscape) {
    // Only what can be tapped looks like a button here; the rest is one line of text (closed doors are in the lead).
    // Both wrap, so nothing is ever cut off at the edge.
    chips = `${household}${openId ? doorChip : ''}${camChip}`;
    const known = [weather, battery, guard].filter(Boolean).join(' · ');
    facts = known ? `<p class="home-facts">${known}</p>` : '';
  }

  return `<div class="page-head"><div>${pageTitle(c)}<p class="lead">${lead.join(' ')}</p>${facts}</div></div>
    ${d.live && needsHousehold(s) ? '' : `<ul class="people" aria-label="${t('home.people')}">${people}</ul>`}
    ${chips ? `<div class="chips home-chips">${chips}</div>` : ''}`;
}

/** The floors: a plan of the one that shows, or on a phone the list of its rooms. */
function floorCard(c) {
  const { s, d, t } = c;
  const floor = shownFloor(d, s.floor);
  const hasDoors = homeSummary(d).doors.length > 0;
  const phone = s.layout === 'phone';
  const floorTabs = seg(t('plan.floors'), d.floors.map((fl) => ({ label: floorName(c, fl), on: fl.id === floor.id, attrs: act('floor', fl.id) })), 'seg-wrap');
  // A phone starts editing in one place, the pencil in the top bar; the floors' own button follows it.
  const mayEdit = canEditConfig(s) && !s.locked && (!phone || s.edit || s.planEdit);
  const editLabel = t(s.planEdit ? 'common.close' : 'common.edit'); // Done ends all editing, in the bar on top
  const editBtn = !mayEdit ? '' : `<button type="button" class="btn${s.planEdit ? ' is-on' : ''}" aria-pressed="${s.planEdit}" aria-label="${editLabel}" ${act('plan-edit')}>${icon('edit')}<span>${editLabel}</span></button>`;
  return `<section class="card plan" aria-label="${t('plan.title')}">
      <div class="plan-head">${floorTabs}${editBtn}</div>
      ${phone ? roomList(c, floor) : floorplan(c, floor) + legend(c, hasDoors)}
      ${s.planEdit && !s.locked ? planEditor(c) : ''}
    </section>`;
}

export function homeView(c) {
  const { s, t } = c;
  const head = piece(c, 'home/head', () => homeHead(c));
  const plan = piece(c, 'home/plan', () => floorCard(c), 'card is-lead');
  // Where a card goes on a wide screen; on a phone this chooses it for the tablet on the wall.
  const tools = (id, name) => select({
    label: t('layout.place', { name }), input: 'card-place', arg: id,
    options: HOME_PLACES.map((place) => ({ value: place, label: t(`layout.place.${place}`), selected: homePlace(c.cfg, id) === place })),
  });
  // A phone and an upright tablet have one column: every card, in the household's order.
  if (!planBeside(s.layout)) return `${head}${plan}${cardGrid(c, 'home', HOME_CARDS, 'grid-home', () => true, { tools })}`;

  // Wide: each card is where the household put it. While editing every place shows, also an empty one.
  const group = (places, cls) => {
    const grid = cardGrid(c, 'home', HOME_CARDS, cls, (id) => places.includes(homePlace(c.cfg, id)), { place: places[0], tools });
    if (grid.includes('card-slot')) return grid;
    return s.edit ? `<div class="grid ${cls} drop-zone" data-place="${places[0]}"><p>${t('layout.dropHere', { place: t(`layout.place.${places[0]}`) })}</p></div>` : '';
  };
  // On a smaller screen there is one column beside the plan. It is on the left when its cards were put there.
  const beside = c.cfg.cards.home.map((id) => homePlace(c.cfg, id)).filter((place) => place === 'left' || place === 'right');
  const flipped = beside.length > 0 && beside.every((place) => place === 'left');
  const left = s.roomy || flipped ? group(['left'], 'home-side is-left') : '';
  const right = s.roomy ? group(['right'], 'home-side') : flipped ? '' : group(['right', 'left'], 'home-side');
  const above = group(['top'], 'home-top');
  if (!left && !right) return `${head}${above}${plan}${group(['under', 'below'], 'grid-home')}`;
  return `<div class="home-split${left ? ' has-left' : ''}${right ? ' has-right' : ''}${!s.roomy || (left && right) ? ' is-snug' : ''}">${left}<div class="home-main">${head}${above}${plan}${group(['under'], 'home-under')}</div>${right}</div>
    ${group(['below'], 'grid-home')}`;
}
