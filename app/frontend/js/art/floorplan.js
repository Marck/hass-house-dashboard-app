// Interactive isometric floor plan. The geometry is generated from the
// configured rooms (see planlayout.js); it is a schematic, not a real home layout.
import { esc, pts } from '../util.js';
import { icon } from '../icons.js';
import { act, roomName, roomNameRaw, floorNameRaw } from '../views/parts.js';
import { roomSummary, lightState, readOnlyEntity } from '../model.js';
import { playingRooms } from '../music.js';
import { backToFront, liesLow, overlaps } from '../plan.js';
import { iso, groundEllipse, percent } from './iso.js';

const W = 1000;
/** Room above the floor for the pins that float over it. */
const PIN_SPACE = 74;
/** About how far above its room the round of such a pin is. */
const PIN_DOT = 45;
const MAX_UNIT = 60;
/** How high a room's block is, and how far outside ground lies below its top. */
const THICK = 0.62;
const LOW = -0.36;

/** Parts of an edge that no neighbouring room covers, as [from, to] runs. */
function exposedRuns(from, to, covered) {
  const runs = [];
  let start = null;
  for (let v = from; v < to - 1e-6; v += 0.2) {
    const open = !covered(v + 0.1);
    if (open && start === null) start = v;
    if (!open && start !== null) {
      runs.push([start, v]);
      start = null;
    }
  }
  if (start !== null) runs.push([start, to]);
  return runs;
}

export function roomStatusText(c, id) {
  const { d, t, tn } = c;
  const room = d.rooms[id];
  const sum = roomSummary(d, id);
  const parts = [];
  if (room.motion === 'now') parts.push(t('room.motion.now'));
  if (sum.doorOpen) parts.push(t('room.door.open'));
  if (sum.doorUnknown) parts.push(t('room.door.unknown'));
  if (playingRooms(d, c.cfg).includes(id)) parts.push(t('room.music'));
  if (sum.on) parts.push(tn('room.lightsOn', sum.on));
  if (sum.unavailable) parts.push(tn('room.unreachable', sum.unavailable));
  if (sum.missing) parts.push(tn('room.configWarn', sum.missing));
  return parts;
}

const shape = (cls, points, more = '') => `<polygon class="${cls}" points="${pts(points)}"${more}/>`;
const path = (cls, d) => (d ? `<path class="${cls}" d="${d}"/>` : '');
const line = (P, a, b) => `M${pts([P(...a)])}L${pts([P(...b)])}`;
const ring = (points) => `M${points.map((p) => pts([p])).join('L')}Z`;

/** The colours of the glass blocks; one set per drawing, whatever it holds. */
const GRADIENTS = `<defs>${[['top', 0, 0, 1, 1], ['lit', 0, 0, 1, 1], ['out', 0, 0, 1, 1], ['grass', 0, 0, 1, 1], ['l', 0, 0, 0, 1], ['r', 0, 0, 0, 1]]
  .map(([id, x1, y1, x2, y2]) => `<linearGradient id="pg-${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop class="pg-${id}-a"/><stop offset="1" class="pg-${id}-b"/></linearGradient>`).join('')}</defs>`;

/** Lines over a floor, one path however many tiles there are. */
function tiles(P, [x, y, w, h], z, step = 0.5) {
  let d = '';
  for (let v = step; v < w - 1e-6; v += step) d += line(P, [x + v, y, z], [x + v, y + h, z]);
  for (let v = step; v < h - 1e-6; v += step) d += line(P, [x, y + v, z], [x + w, y + v, z]);
  return path('plan-tiles', d);
}

/** A solid box: its two sides you see and its top. */
const box = (P, [x, y, w, h], z0, z1, cls) => shape(`${cls} is-l`, [P(x, y + h, z0), P(x + w, y + h, z0), P(x + w, y + h, z1), P(x, y + h, z1)])
  + shape(`${cls} is-r`, [P(x + w, y, z0), P(x + w, y + h, z0), P(x + w, y + h, z1), P(x + w, y, z1)])
  + shape(`${cls} is-top`, [P(x, y, z1), P(x + w, y, z1), P(x + w, y + h, z1), P(x, y + h, z1)]);

const bush = (P, x, y, z, r) => {
  const [cx, cy] = P(x, y, z);
  return `<ellipse class="plan-bush" cx="${cx.toFixed(1)}" cy="${(cy - r * 0.5).toFixed(1)}" rx="${r.toFixed(1)}" ry="${(r * 0.8).toFixed(1)}"/>`;
};
const greenery = (P, [x, y, w, h], z, unit) => bush(P, x + w * 0.12, y + h * 0.16, z, unit * 0.2) + bush(P, x + w * 0.88, y + h * 0.14, z, unit * 0.26) + bush(P, x + w * 0.13, y + h * 0.86, z, unit * 0.23);

/** Steps that climb away from the viewer, along the longer side. */
function stairs(P, [x, y, w, h], base) {
  const alongY = h >= w;
  const steps = Math.max(4, Math.min(8, Math.round((alongY ? h : w) * 2.5)));
  const run = (alongY ? h : w) / steps;
  const rise = 0.95 / steps;
  let [tops, fronts, edge] = ['', '', []];
  for (let i = 0; i < steps; i += 1) { // 0 is the lowest step, at the front
    const [z0, z1] = [base + i * rise, base + (i + 1) * rise];
    const far = (alongY ? y + h : x + w) - i * run;
    const near = far - run;
    tops += ring(alongY ? [P(x, near, z1), P(x + w, near, z1), P(x + w, far, z1), P(x, far, z1)] : [P(near, y, z1), P(far, y, z1), P(far, y + h, z1), P(near, y + h, z1)]);
    fronts += ring(alongY ? [P(x, far, z0), P(x + w, far, z0), P(x + w, far, z1), P(x, far, z1)] : [P(far, y, z0), P(far, y + h, z0), P(far, y + h, z1), P(far, y, z1)]);
    edge = edge.concat(alongY ? [P(x + w, far, z0), P(x + w, far, z1), P(x + w, near, z1)] : [P(far, y + h, z0), P(far, y + h, z1), P(near, y + h, z1)]);
  }
  edge.push(alongY ? P(x + w, y, base) : P(x, y + h, base));
  return path(`plan-step ${alongY ? 'is-r' : 'is-l'}`, ring(edge)) + path(`plan-step ${alongY ? 'is-l' : 'is-r'}`, fronts) + path('plan-step is-top', tops);
}

/** What is no ordinary room. Without a link to Home Assistant it is only drawn; a room can look like one too. */
const PART_ART = {
  terrace: (o) => o.slab(LOW, 'out') + tiles(o.P, o.pos, LOW),
  garden: (o) => o.slab(LOW - 0.08, 'grass') + greenery(o.P, o.pos, LOW - 0.08, o.unit),
  pool({ P, pos: [x, y, w, h], slab }) {
    const [a, z] = [0.22, LOW - 0.14];
    const [x2, y2] = [x + w - a, y + h - a];
    const rim = [P(x + a, y + a, LOW), P(x2, y + a, LOW), P(x2, y2, LOW), P(x + a, y2, LOW)];
    return slab(LOW, 'out') + shape('plan-pool-wall', rim)
      + shape('plan-water', [P(x + a, y + a, z), P(x2, y + a, z), P(x2, y2, LOW), P(x + a, y2, LOW)])
      + path('plan-ripple', line(P, [x + w * 0.3, y + h * 0.35, z], [x + w * 0.55, y + h * 0.35, z]) + line(P, [x + w * 0.5, y + h * 0.6, z], [x + w * 0.8, y + h * 0.6, z]));
  },
  balcony({ P, pos: [x, y, w, h], pos }) {
    const up = 0.42;
    let rail = line(P, [x, y + h, up], [x + w, y + h, up]) + line(P, [x + w, y + h, up], [x + w, y, up]);
    for (let v = 0; v <= w + 1e-6; v += 0.5) rail += line(P, [x + v, y + h, 0], [x + v, y + h, up]);
    for (let v = 0; v < h; v += 0.5) rail += line(P, [x + w, y + v, 0], [x + w, y + v, up]);
    return box(P, pos, -0.16, 0, 'plan-slab') + tiles(P, pos, 0) + path('plan-rail', rail);
  },
  hallway: (o) => o.glass('is-hall'),
  stairs: (o) => stairs(o.P, o.pos, o.inside ? 0 : -THICK),
  carport({ P, pos: [x, y, w, h], slab, pos }) {
    const [z, a] = [0.72, 0.12];
    const posts = [[x + a, y + a], [x + w - a, y + a], [x + a, y + h - a], [x + w - a, y + h - a]].map(([px, py]) => line(P, [px, py, LOW - 0.1], [px, py, z])).join('');
    return slab(LOW - 0.1, 'out') + path('plan-post', posts) + box(P, pos, z, z + 0.12, 'plan-canopy');
  },
  shed({ P, pos: [x, y, w, h] }) {
    const [back, front] = SHED_ROOF;
    return shape('plan-shed is-l', [P(x, y + h, -THICK), P(x + w, y + h, -THICK), P(x + w, y + h, front), P(x, y + h, front)])
      + shape('plan-shed is-r', [P(x + w, y, -THICK), P(x + w, y + h, -THICK), P(x + w, y + h, front), P(x + w, y, back)])
      + shape('plan-shed is-door', [P(x + w * 0.32, y + h, -THICK), P(x + w * 0.62, y + h, -THICK), P(x + w * 0.62, y + h, 0.12), P(x + w * 0.32, y + h, 0.12)])
      + shape('plan-shed is-top', [P(x - 0.08, y - 0.08, back + 0.03), P(x + w + 0.08, y - 0.08, back + 0.03), P(x + w + 0.08, y + h + 0.08, front), P(x - 0.08, y + h + 0.08, front)]);
  },
};
const TALL = ['shed', 'carport', 'stairs'];
const SHED_ROOF = [0.75, 0.3]; // its height at the back and at the front

/** Soft without a blur filter, which an old tablet repaints slowly: a few larger outlines over each other. */
function shadow(P, items) {
  return [0.5, 0.3, 0.1].map((grow) => path('plan-shadow', items.map(({ pos: [x, y, w, h] }) => {
    const [z, dx] = [-THICK - 0.32, 0.18];
    return ring([P(x - grow + dx, y - grow + dx, z), P(x + w + grow + dx, y - grow + dx, z), P(x + w + grow + dx, y + h + grow + dx, z), P(x - grow + dx, y + h + grow + dx, z)]);
  }).join(''))).join('');
}

/** As large as a finger needs, but not over the next lamp or the room's own button: nearer than that, its target is smaller. */
const FINGER = 44;
const LEAST = 24;

/**
 * The lamps with a place of their own, as buttons that switch them. One that this dashboard may not switch is only
 * drawn. `bulbs`: [{ id, at: [x, y] on the drawing, state, room }], all of a floor's. `pins`: where the rooms' buttons are.
 */
function bulbButtons(c, bulbs, pins, H) {
  const { d, t, tx } = c;
  return bulbs.map((b) => {
    const near = Math.min(...bulbs.filter((o) => o !== b).map((o) => o.at).concat(pins).map(([x, y]) => Math.hypot(x - b.at[0], y - b.at[1])));
    const place = `data-style="left:${percent(b.at[0], W)};top:${percent(b.at[1], H)};width:max(${LEAST}px, min(${FINGER}px, ${percent(near, W)}))"`;
    const name = esc(`${roomNameRaw(c, b.room)}, ${tx(d.lights[b.id].nameKey)}`);
    if (readOnlyEntity(d, b.id)) return `<span class="bulb is-${b.state}" role="img" aria-label="${name}, ${t(`light.state.${b.state}`)}" ${place}><i>${icon('bulb')}</i></span>`;
    return `<button type="button" class="bulb is-${b.state}" aria-pressed="${b.state === 'on'}" aria-label="${name}"${b.state === 'unavailable' ? ' aria-disabled="true"' : ''} ${place} ${act('light', b.id)}><i>${icon('bulb')}</i></button>`;
  }).join('');
}

export function floorplan(c, floor) {
  const { d, s, t, f } = c;
  const rooms = floor.rooms.map((id) => ({ id, kind: 'room', pos: d.rooms[id].geom, room: d.rooms[id] }));
  const parts = floor.parts || [];
  const items = rooms.concat(parts);
  if (!items.length) return `<p class="plan-empty">${t('plan.empty')}</p>`;
  const maxX = Math.max(...items.map(({ pos }) => pos[0] + pos[2]));
  const maxY = Math.max(...items.map(({ pos }) => pos[1] + pos[3]));
  // Shrink the grid unit for large floors so the whole plan stays inside the view box.
  const unit = Math.min(MAX_UNIT, 920 / ((maxX + maxY) * Math.cos(Math.PI / 6)), 620 / ((maxX + maxY) * 0.5 + THICK + 0.7));
  const H = Math.max(400, Math.round(((maxX + maxY) * 0.5 + THICK + 0.6) * unit) + PIN_SPACE);
  const P = iso(unit, W / 2 - ((maxX - maxY) * unit * Math.cos(Math.PI / 6)) / 2, (H + PIN_SPACE - ((maxX + maxY) * 0.5 + THICK + 0.6) * unit) / 2);
  // Neighbours at the same height hide each other's sides; outside lies lower.
  const looks = (i) => (i.kind === 'room' ? i.room.look || 'room' : i.kind);
  const isLow = (i) => (i.kind === 'room' && !i.room.look ? Boolean(i.room.outdoor) : liesLow(looks(i)));
  const hidden = (item) => {
    const same = items.filter((o) => o !== item && o.kind !== 'stairs' && isLow(o) === isLow(item) && !TALL.includes(looks(o)));
    return (x, y) => same.some(({ pos: [ox, oy, w, h] }) => x > ox && x < ox + w && y > oy && y < oy + h);
  };

  let shapes = '';
  let outlines = '';
  let pins = '';
  const bulbs = [];
  const pinned = [];

  backToFront(items).forEach((item) => {
    const { pos: [x, y, w, depth], pos, room } = item;
    const top = (z) => [P(x, y, z), P(x + w, y, z), P(x + w, y + depth, z), P(x, y + depth, z)];
    /** The sides nothing stands against, down to the ground. */
    const sides = (z) => {
      const covered = hidden(item);
      const side = (a, b) => shape('', [P(...a, z), P(...b, z), P(...b, -THICK), P(...a, -THICK)]).replace(' class=""', '');
      const left = exposedRuns(x, x + w, (v) => covered(v, y + depth + 0.05)).map(([a, b]) => side([a, y + depth], [b, y + depth])).join('');
      const right = exposedRuns(y, y + depth, (v) => covered(x + w + 0.05, v)).map(([a, b]) => side([x + w, a], [x + w, b])).join('');
      return `<g class="plan-side-l" fill="url(#pg-l)">${left}</g><g class="plan-side-r" fill="url(#pg-r)">${right}</g>`;
    };
    /** A see-through block: its far edges show through the top. */
    const glass = (cls, fill = 'top') => `${sides(0)}${shape(`plan-top ${cls}`.trim(), top(0), ` fill="url(#pg-${fill})"`)}
      ${path('plan-inner', line(P, [x, y, 0], [x, y, -THICK]) + line(P, [x, y, -THICK], [x + w, y, -THICK]) + line(P, [x, y, -THICK], [x, y + depth, -THICK]))}`;
    const slab = (z, fill) => `<g class="plan-low">${sides(z)}</g>${shape('plan-top is-out', top(z), ` fill="url(#pg-${fill})"`)}`;

    if (!room) {
      const inside = item.kind === 'stairs' && items.some((o) => o !== item && o.kind !== 'stairs' && overlaps(o.pos, pos) && !isLow(o));
      shapes += `<g class="plan-part is-${item.kind}">${PART_ART[item.kind]({ P, pos, unit, slab, glass, inside })}</g>`;
      if (item.label) {
        const [lx, ly] = P(x + w / 2, y + depth / 2, isLow(item) ? LOW : 0);
        pins += `<span class="plan-tag" data-style="left:${percent(lx, W)};top:${percent(ly, H)}">${esc(item.label)}</span>`;
      }
      return;
    }

    const small = w * unit < 110 || depth * unit < 90;
    const sum = roomSummary(d, item.id);
    const z = isLow(item) ? LOW : 0;
    // Everything about a shed is on its roof: that covers the ground.
    const roof = looks(item) === 'shed';
    const [cx, cy] = P(x + w / 2, y + depth / 2, roof ? (SHED_ROOF[0] + SHED_ROOF[1]) / 2 : z);
    const classes = ['plan-room'];
    if (isLow(item)) classes.push('is-outdoor');
    if (sum.on) classes.push('is-lit');
    if (s.room === item.id) classes.push('is-selected');

    const oval = (cls, rx, ry) => `<ellipse class="${cls}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}"/>`;
    let marks = '';
    if (room.motion) {
      const [rx, ry] = groundEllipse(Math.min(w, depth) * 0.36, unit);
      marks += room.motion === 'now' ? oval('plan-motion', rx, ry) + oval('plan-motion is-inner', rx * 0.55, ry * 0.55) : oval('plan-motion is-faded', rx, ry);
    }
    if (sum.doorOpen) {
      const [hx, hy] = [x + w * 0.3, y + depth]; // over the neighbours, so an open door is never hidden
      outlines += shape('plan-door', [P(hx, hy, z), P(hx + 0.2, hy + 0.72, z), P(hx + 0.2, hy + 0.72, z + 0.9), P(hx, hy, z + 0.9)]);
    }
    const own = (c.cfg.rooms[item.id] || {}).lamps || {};
    room.lights.forEach((lid, i, all) => {
      const state = lightState(d, lid);
      if (own[lid]) {
        const [u, v] = own[lid];
        const at = P(x + w * u, y + depth * v, roof ? SHED_ROOF[0] + (SHED_ROOF[1] - SHED_ROOF[0]) * v : z);
        bulbs.push({ id: lid, at, state, room: item.id });
        if (state !== 'on') return;
        const [rx, ry] = groundEllipse(0.55, unit);
        marks += `<ellipse class="plan-glow" cx="${at[0].toFixed(1)}" cy="${at[1].toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}"/>`;
        return;
      }
      if (state !== 'on') return;
      const [lx, ly] = P(x + (w * (i + 1)) / (all.length + 1), y + depth * 0.78, roof ? SHED_ROOF[1] + 0.1 : z);
      marks += `<circle class="plan-lamp" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="5"/>`;
    });
    // The pin floats above the room: its shadow says where.
    if (!small) marks += oval('plan-spot', unit * 0.3, unit * 0.15);

    const green = room.icon === 'tree';
    const lit = (paint) => (z2, fill) => paint(z2, sum.on ? 'lit' : fill);
    const ground = PART_ART[looks(item)] ? PART_ART[looks(item)]({ P, pos, unit, slab: lit(slab), glass: lit(glass), inside: false })
      : !isLow(item) ? glass('', sum.on ? 'lit' : 'top')
      : slab(LOW, sum.on ? 'lit' : green ? 'grass' : 'out') + (green ? greenery(P, pos, LOW, unit) : tiles(P, pos, LOW));
    shapes += `<g class="${classes.join(' ')}" data-action="room" data-arg="${esc(item.id)}">${ground}${marks}</g>`;
    if (sum.attention) outlines += shape('plan-attn', roof ? [P(x, y, SHED_ROOF[0]), P(x + w, y, SHED_ROOF[0]), P(x + w, y + depth, SHED_ROOF[1]), P(x, y + depth, SHED_ROOF[1])] : top(z));

    pinned.push([cx, cy], ...(small ? [] : [[cx, cy - PIN_DOT]]));
    const name = roomName(c, item.id);
    const temp = room.temp === undefined ? '' : f.temp(room.temp, 0);
    const status = roomStatusText(c, item.id);
    const label = [name, temp, ...status].filter(Boolean).join(', ');
    const dot = small ? '' : `<span class="pin-dot">${icon(room.icon)}${sum.attention ? `<i class="pin-badge is-attn">${icon('alert')}</i>` : ''}${room.motion === 'now' ? `<i class="pin-badge is-motion">${icon('walk')}</i>` : ''}</span><span class="pin-stem"></span>`;
    pins += `<button type="button" class="pin${small ? ' pin-small' : ''}${sum.attention ? ' is-attn' : ''}" data-style="left:${percent(cx, W)};top:${percent(cy, H)}" aria-label="${label}" ${act('room', item.id)}>
      ${dot}<span class="pin-label"><b>${name}</b>${temp ? ` <span>${temp}</span>` : ''}${room.motion === 'now' ? `<em>${t('room.motion.now')}</em>` : ''}</span></button>`;
  });

  return `<div class="plan-art">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('plan.artLabel', { floor: floorNameRaw(c, floor) })}">${GRADIENTS}${shadow(P, items.filter((i) => i.kind !== 'stairs'))}${shapes}${outlines}</svg>
    ${pins}${bulbButtons(c, bulbs, pinned, H)}
  </div>`;
}
