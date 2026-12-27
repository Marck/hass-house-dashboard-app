// Generic isometric property illustration for the energy screen, drawn from the
// household's own arrangement (house.js). It does not depict a real building or
// site. Two drawings over each other: the plot, which stands still, and the
// moving lines, so a tablet repaints only those.
import { esc, pts } from '../util.js';
import { icon } from '../icons.js';
import { act } from '../views/parts.js';
import { hasPanels, turned } from '../house.js';
import { backToFront, isFree } from '../plan.js';
import { iso, percent } from './iso.js';

const W = 960;
const SUN = [850, 96];
const EDGE = 0.5; // ground around everything that stands on the plot
const WING_H = 1.35;
const CANOPY = 1.25;
const lying = ['garden', 'terrace', 'path', 'pool']; // flat on the ground

const poly = (cls, points) => `<polygon class="${cls}" points="${pts(points)}"/>`;
const area = (points) => `M${points.map((p) => pts([p])).join('L')}Z`;
const line = (a, b) => `M${pts([a])}L${pts([b])}`;
/** Many small shapes of one colour as one element: cheap to draw and to keep. */
const path = (cls, d) => (d ? `<path class="${cls}" d="${d}"/>` : '');
const between = (a, b, k) => a + (b - a) * k;
const steps = (n) => Array.from({ length: Math.max(0, n) }, (_, i) => i);

const storey = (house) => (house.floors > 2 ? 0.92 : 1.05);
const eaves = (house) => 0.2 + house.floors * storey(house);
const rise = ({ pos: [, , w, d] }) => Math.min(1.6, Math.min(w, d) * 0.4);
const shedTop = ([, , , d]) => 1.05 + Math.min(1, d * 0.42);
const heightOf = (house, item) => ({ house: eaves(house) + (house.roof === 'gable' ? rise(item) : 0.2) + 0.55, wing: WING_H + 0.5, shed: shedTop(item.pos) + 0.1, carport: CANOPY + 0.2, tree: 1.5, cypress: 1.9 }[item.kind] || 0.8);

/** Everything the drawing and its labels need to know: the scale, the parts in place and what a label points at. */
let last = {};
function scene(house) {
  const key = JSON.stringify(house);
  if (last.key === key) return last;
  const { items, w, h, front } = turned(house);
  const [X, Y] = [Math.max(8, w) + EDGE * 2, Math.max(6, h) + EDGE * 2];
  items.forEach((item) => { item.pos[0] += EDGE + (X - EDGE * 2 - w) / 2; item.pos[1] += EDGE + (Y - EDGE * 2 - h) / 2; });
  const unit = Math.min(50, 965 / (X + Y));
  const needed = items.map((item) => (heightOf(house, item) - (item.pos[0] + item.pos[1]) / 2) * unit + 8);
  const top = Math.max(92, ...needed);
  const P = iso(unit, W / 2 - ((X - Y) * unit * Math.cos(Math.PI / 6)) / 2, top);
  const H = Math.round(P(X, Y)[1] + unit * 0.5 + 72);
  last = { key, house, items, X, Y, P, H, front, anchors: {} };
  last.anchors = labels(last);
  return last;
}

const middle = ({ pos: [x, y, w, d] }) => [x + w / 2, y + d / 2];
/**
 * Where to point at something that lies on the ground: its middle, or the nearest spot of it that no building stands in
 * front of. A back garden is there as much as a front one, and its name on the roof would be the name of the house.
 */
function groundSpot({ P, house, items }, item) {
  const [mx, my] = middle(item);
  if (!lying.includes(item.kind)) return P(mx, my);
  const tall = items.filter((o) => ['house', 'wing', 'shed'].includes(o.kind)).map((o) => ({ pos: o.pos, h: heightOf(house, o) }));
  const near = 0.4; // room for the name itself
  // Seen from here a point at height t covers the ground t further back in both directions.
  const covered = ([gx, gy]) => tall.some(({ pos: [x, y, w, d], h }) => Math.max(x - near - gx, y - near - gy, 0) <= Math.min(x + w + near - gx, y + d + near - gy, h));
  const [x, y, w, d] = item.pos;
  const along = (from, size) => steps(Math.floor((size - 0.8) / 0.25) + 1).map((i) => from + 0.4 + i * 0.25);
  const far = ([a, b]) => (a - mx) ** 2 + (b - my) ** 2;
  const spots = [[mx, my]].concat(along(x, w).flatMap((a) => along(y, d).map((b) => [a, b]))).filter((spot) => !covered(spot));
  return P(...(spots.length ? spots.reduce((best, spot) => (far(spot) < far(best) ? spot : best)) : [mx, my]));
}
function panelSpot({ P, house }, item) {
  const [x, y] = middle(item);
  if (item.kind === 'house' && house.roof === 'gable') {
    const quarter = Math.min(item.pos[2], item.pos[3]) / 4;
    const at = eaves(house) + rise(item) / 2;
    return item.pos[2] >= item.pos[3] ? P(x, y + quarter, at) : P(x + quarter, y, at);
  }
  return P(x, y, { house: eaves(house) + 0.35, wing: WING_H + 0.2, shed: (1.05 + shedTop(item.pos)) / 2, carport: CANOPY + 0.13, solar: 0.4 }[item.kind]);
}

/** What each label points at, and a free place for the label around the plot, as near as possible. */
function labels(sc) {
  const { P, X, Y, H, items, house } = sc;
  const one = (kind) => items.find((item) => item.kind === kind);
  const home = one('house');
  const panels = items.filter(hasPanels).sort((a, b) => Number(b.kind === 'shed') - Number(a.kind === 'shed'))[0];
  const at = {
    house: P(home.pos[0] + home.pos[2] * 0.2, home.pos[1] + home.pos[3], eaves(house) - 0.3),
    solar: panels ? panelSpot(sc, panels) : [SUN[0], SUN[1] + 46],
    battery: P(...middle(one('battery')), 0.5), generator: P(...middle(one('generator')), 0.4),
  };
  items.filter((item) => item.water).slice(0, 4).forEach((item, i) => { at[`zone_0${i + 1}`] = groundSpot(sc, item); });
  const [T, L, B, R] = [P(0, 0), P(0, Y), P(X, Y), P(X, 0)];
  const spot = (a, b, k, dx, dy) => [Math.min(W - 112, Math.max(112, between(a[0], b[0], k) + dx)), Math.min(H - 36, Math.max(40, between(a[1], b[1], k) + dy))];
  const free = [spot(L, T, 0.5, 0, -115), spot(L, T, 0.12, 0, -90), spot(T, R, 0.78, 0, -62), spot(L, B, 0.04, 10, 72), spot(L, B, 0.4, -34, 84), spot(L, B, 0.8, -56, 104),
    spot(R, B, 0.86, 64, 104), spot(R, B, 0.42, 30, 76)];
  if (!panels) {
    // Without panels that label is under the sun, in place of one that would be there as well.
    const near = free.findIndex(([x, y]) => Math.abs(x - SUN[0]) < 120 && Math.abs(y - 205) < 50);
    free.splice(near < 0 ? free.length : near, 1, [SUN[0], 205]);
  }
  const keys = Object.keys(at);
  // Upward only for the house and its panels: a line up from the garden would cross the buildings.
  const far = (key, i) => Math.hypot(at[key][0] - free[i][0], at[key][1] - free[i][1]) + (free[i][1] < at[key][1] && !['house', 'solar'].includes(key) ? 160 : 0);
  const pick = keys.map((_, i) => i);
  // Swap while that makes the lines shorter; with this few it takes a handful of rounds.
  for (let better = true, round = 0; better && round < 20; round += 1) {
    better = false;
    keys.forEach((key, a) => free.forEach((_, i) => {
      const b = pick.indexOf(i);
      if (b === a) return;
      const now = far(key, pick[a]) + (b < 0 ? 0 : far(keys[b], i));
      if (far(key, i) + (b < 0 ? 0 : far(keys[b], pick[a])) < now - 0.01) {
        if (b >= 0) pick[b] = pick[a];
        pick[a] = i;
        better = true;
      }
    }));
  }
  return Object.fromEntries(keys.map((key, i) => [key, { at: at[key], chip: free[pick[i]] }]));
}
/** Anchor points (in view box units) that callout chips attach to. */
export const anchors = (house) => scene(house).anchors;

/** The drawing tools for one scale. */
function tools(P) {
  const flat = (cls, x0, y0, x1, y1, z = 0) => poly(cls, [P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)]);
  const box = (x0, y0, x1, y1, h, cls, z = 0) => poly(`${cls} wall-l`, [P(x0, y1, z), P(x1, y1, z), P(x1, y1, h), P(x0, y1, h)])
    + poly(`${cls} wall-r`, [P(x1, y0, z), P(x1, y1, z), P(x1, y1, h), P(x1, y0, h)]) + flat(`${cls} top`, x0, y0, x1, y1, h);
  const joints = (x0, y0, x1, y1, step, z = 0) => {
    let d = '';
    for (let x = x0 + step; x < x1 - 0.1; x += step) d += line(P(x, y0, z), P(x, y1, z));
    for (let y = y0 + step; y < y1 - 0.1; y += step) d += line(P(x0, y, z), P(x1, y, z));
    return path('art-joints', d);
  };
  const oval = (cls, x, y, dx, dy, rx, ry) => { const [cx, cy] = P(x, y); return `<ellipse class="${cls}" cx="${(cx + dx).toFixed(1)}" cy="${(cy + dy).toFixed(1)}" rx="${rx}" ry="${ry}"/>`; };
  const shade = ([x, y, w, d], h) => area([P(x, y + d), P(x + w, y + d), P(x + w, y), P(x + w + h * 0.5, y + h * 0.1), P(x + w + h * 0.5, y + d + h * 0.28), P(x + h * 0.4, y + d + h * 0.28)]);
  return { flat, box, joints, oval, shade };
}

/** Windows on one wall; at(u, z) is a point of it, each window is [u0, u1, z0, z1]. */
function windows(at, list) {
  const all = (fn) => list.map(fn).join('');
  const pane = ([a, b, z0, z1]) => area([at(a, z0), at(b, z0), at(b, z1), at(a, z1)]);
  return path('art-window', all(pane)) + path('art-shine', all(([a, b, z0, z1]) => area([at(a, z1), at(between(a, b, 0.4), z1), at(a, between(z0, z1, 0.35))])))
    + path('art-frame', all(pane) + all(([a, b, z0, z1]) => line(at((a + b) / 2, z0), at((a + b) / 2, z1)))) + path('art-sill', all(([a, b, z0]) => line(at(a - 0.06, z0), at(b + 0.06, z0))));
}
/** Solar panels on any plane: corner(u, v) with u and v from 0 to 1. */
function solar(corner, wide, deep) {
  const [cols, rows] = [Math.max(2, Math.round(wide / 0.65)), Math.max(1, Math.round(deep / 0.85))];
  const grid = steps(cols - 1).map((i) => line(corner((i + 1) / cols, 0), corner((i + 1) / cols, 1))).join('') + steps(rows - 1).map((i) => line(corner(0, (i + 1) / rows), corner(1, (i + 1) / rows))).join('');
  return poly('art-panel', [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]) + poly('art-shine', [corner(0.06, 0), corner(0.3, 0), corner(0.62, 1), corner(0.38, 1)]) + path('art-panel-grid', grid);
}

function drawing({ P, X, Y, house, items, front }, has, roomOf) {
  const { flat, box, joints, oval, shade } = tools(P);
  const plane = (x0, x1, y0, z0, y1, z1) => (u, v) => P(between(x0, x1, u), between(y0, y1, v), between(z0, z1, v));
  const row = (len) => steps(Math.max(1, Math.round(len / 1.65))).map((i, _, all) => ((i + 0.5) * len) / all.length);

  const draw = {
    garden([x, y, w, d], item) {
      const wide = w >= d;
      const [bw, bd] = wide ? [w - 0.5, Math.min(1.2, d * 0.55)] : [Math.min(1.2, w * 0.55), d - 0.5];
      const [bx, by] = [x + (w - bw) / 2, y + (d - bd) / 2];
      let dots = '';
      for (let i = 0; i < Math.min(40, bw * bd * 6); i += 1) dots += `M${pts([P(bx + 0.12 + ((i * 0.37) % (bw - 0.2)), by + 0.12 + ((i * 0.53) % (bd - 0.2)))])}h0`; // scattered, but the same every time
      const [cx, cy] = [x + w / 2, y + d / 2];
      return flat('art-lawn', x, y, x + w, y + d) + flat('art-bed', bx, by, bx + bw, by + bd) + path('art-bloom', dots)
        + (item.water ? path('art-hose', wide ? line(P(bx, cy), P(bx + bw, cy)) : line(P(cx, by), P(cx, by + bd))) : '');
    },
    path: ([x, y, w, d]) => flat('art-paving', x, y, x + w, y + d) + joints(x, y, x + w, y + d, 0.55),
    terrace: ([x, y, w, d]) => flat('art-deck', x, y, x + w, y + d) + joints(x, y, x + w, y + d, 0.5),
    pool: ([x, y, w, d]) => flat('art-paving', x, y, x + w, y + d) + flat('art-pool-wall', x + 0.25, y + 0.25, x + w - 0.25, y + d - 0.25)
      + poly('art-pool', [P(x + 0.25, y + 0.25, -0.16), P(x + w - 0.25, y + 0.25, -0.16), P(x + w - 0.25, y + d - 0.25), P(x + 0.25, y + d - 0.25)])
      + path('art-ripple', [[0.3, 0.45], [0.5, 0.65]].map(([u, v]) => line(P(x + w * u, y + d * v), P(x + w * u + 0.7, y + d * v))).join('')),
    table([x, y]) {
      const [px, py] = P(x + 0.5, y + 0.5);
      const at = (dx, dy) => `${(px + dx).toFixed(1)},${(py + dy).toFixed(1)}`;
      return box(x + 0.15, y + 0.25, x + 0.85, y + 0.75, 0.36, 'art-table', 0.28) + `<path class="art-pole" d="M${at(0, -10)}L${at(0, -60)}"/><path class="art-parasol" d="M${at(-31, -50)}L${at(0, -68)}L${at(31, -50)}Q${at(16, -40)} ${at(0, -40)}Q${at(-16, -40)} ${at(-31, -50)}Z"/><path class="art-parasol-line" d="M${at(0, -68)}L${at(-10, -41)}M${at(0, -68)}L${at(12, -41)}"/>`;
    },
    tree: ([x, y]) => `<path class="art-trunk" d="M${pts([P(x + 0.5, y + 0.5)])}v-22"/>${oval('art-tree', x + 0.5, y + 0.5, 0, -38, 20, 21)}${oval('art-tree', x + 0.5, y + 0.5, 11, -28, 13, 12)}${oval('art-leaf', x + 0.5, y + 0.5, -7, -45, 9, 8)}`,
    cypress: ([x, y]) => `<path class="art-trunk" d="M${pts([P(x + 0.5, y + 0.5)])}v-22"/>${oval('art-tree', x + 0.5, y + 0.5, 0, -46, 10, 32)}${oval('art-leaf', x + 0.5, y + 0.5, -3, -54, 4, 18)}`,
    bush: ([x, y]) => oval('art-bush', x + 0.5, y + 0.5, 0, -8, 17, 12) + oval('art-leaf', x + 0.5, y + 0.5, -5, -12, 8, 5),
    hedge: ([x, y, w, d]) => (w >= d ? box(x, y + d / 2 - 0.16, x + w, y + d / 2 + 0.16, 0.4, 'art-hedge') : box(x + w / 2 - 0.16, y, x + w / 2 + 0.16, y + d, 0.4, 'art-hedge')),
    battery: ([x, y]) => (has('battery') ? box(x + 0.25, y + 0.25, x + 0.75, y + 0.75, 0.9, 'art-battery') + path('art-led', line(P(x + 0.37, y + 0.75, 0.72), P(x + 0.63, y + 0.75, 0.72))) : ''),
    generator: ([x, y]) => (has('generator') ? box(x + 0.2, y + 0.25, x + 0.8, y + 0.75, 0.55, 'art-generator') + path('art-joints', [0.2, 0.3, 0.4].map((z) => line(P(x + 0.3, y + 0.75, z), P(x + 0.7, y + 0.75, z))).join('')) : ''),
    solar([x, y, w, d]) {
      const high = Math.min(0.9, d * 0.4) + 0.15;
      return path('art-post', [x + 0.2, x + w - 0.2].map((px) => line(P(px, y + 0.1), P(px, y + 0.1, high))).join('')) + solar(plane(x + 0.08, x + w - 0.08, y + d - 0.05, 0.15, y + 0.08, high), w, d);
    },
    wing: ([x, y, w, d], item) => box(x, y, x + w, y + d, WING_H, 'art-house')
      + windows((u, z) => P(x + u, y + d, z), [[w / 2 - 0.8, w / 2, 0.08, 1.1], [w / 2, w / 2 + 0.8, 0.08, 1.1]].map((g) => (w < 2 ? [Math.max(0.15, g[0]), Math.min(w - 0.15, g[1]), g[2], g[3]] : g)))
      + windows((u, z) => P(x + w, y + u, z), row(d).map((u) => [u - 0.4, u + 0.4, 0.45, 1.05]))
      + box(x - 0.05, y - 0.08, x + w + 0.08, y + d + 0.08, WING_H + 0.12, 'art-parapet', WING_H - 0.02) + flat('art-flat', x + 0.08, y + 0.05, x + w - 0.05, y + d - 0.05, WING_H + 0.1)
      + (item.panels ? solar(plane(x + 0.3, x + w - 0.25, y + d - 0.3, WING_H + 0.14, y + 0.35, WING_H + 0.42), w - 0.5, d - 0.6) : flat('art-window', x + w * 0.33, y + d * 0.3, x + w * 0.72, y + d * 0.65, WING_H + 0.12)),
    carport([x, y, w, d], item) {
      const post = (px, py) => line(P(px, py), P(px, py, CANOPY));
      const long = w >= d;
      const [cl, cw] = [Math.min(1.9, Math.max(w, d) - 0.4), Math.min(0.95, Math.min(w, d) - 0.4)];
      const [ax, ay] = long ? [x + (w - cl) / 2, y + (d - cw) / 2] : [x + (w - cw) / 2, y + (d - cl) / 2];
      const car = cl < 1.4 || cw < 0.6 ? '' : (long ? box(ax, ay, ax + cl, ay + cw, 0.42, 'art-car', 0.12) + box(ax + 0.35, ay + 0.06, ax + cl - 0.45, ay + cw - 0.06, 0.74, 'art-car is-cabin', 0.42)
        : box(ax, ay, ax + cw, ay + cl, 0.42, 'art-car', 0.12) + box(ax + 0.06, ay + 0.35, ax + cw - 0.06, ay + cl - 0.45, 0.74, 'art-car is-cabin', 0.42))
        + [0.2, 0.8].map((k) => (long ? oval('art-wheel', ax + cl * k, ay + cw, 0, -4, 6, 7) : oval('art-wheel', ax + cw, ay + cl * k, 0, -4, 6, 7))).join('');
      return path('art-post', post(x + 0.1, y + 0.1) + post(x + w - 0.1, y + 0.1)) + car + path('art-post', post(x + 0.1, y + d - 0.1) + post(x + w - 0.1, y + d - 0.1)) + box(x, y, x + w, y + d, CANOPY + 0.12, 'art-parapet', CANOPY)
        + (item.panels ? solar(plane(x + 0.15, x + w - 0.15, y + d - 0.15, CANOPY + 0.13, y + 0.15, CANOPY + 0.13), w, d) : '');
    },
    shed([x, y, w, d], item) {
      const [low, high] = [1.05, shedTop([x, y, w, d])];
      const [x1, y1] = [x + w, y + d];
      const roof = plane(x - 0.1, x1 + 0.1, y1 + 0.12, low - 0.03, y - 0.1, high + 0.06);
      const planks = steps(Math.round(w / 0.4) - 1).map((i) => x + (i + 1) * 0.4).map((px) => line(P(px, y1), P(px, y1, low))).join('') + steps(Math.round(d / 0.4) - 1).map((i) => (i + 1) * 0.4).map((v) => line(P(x1, y1 - v), P(x1, y1 - v, between(low, high, v / d)))).join('');
      return poly('art-house wall-l', [P(x, y1), P(x1, y1), P(x1, y1, low), P(x, y1, low)]) + poly('art-house wall-r', [P(x1, y), P(x1, y1), P(x1, y1, low), P(x1, y, high)]) + path('art-planks', planks)
        + poly('art-door', [P(x + 0.25, y1), P(x + 0.8, y1), P(x + 0.8, y1, 0.86), P(x + 0.25, y1, 0.86)]) + windows((u, z) => P(x1, y + u, z), [[d / 2 - 0.3, d / 2 + 0.3, 0.5, 0.95]])
        + poly('art-roof is-back', [P(x1 + 0.1, y1 + 0.12, low - 0.03), P(x1 + 0.1, y - 0.1, high + 0.06), P(x1 + 0.1, y - 0.1, high - 0.05), P(x1 + 0.1, y1 + 0.12, low - 0.14)])
        + poly('art-roof', [roof(0, 0), roof(1, 0), roof(1, 1), roof(0, 1)])
        + (item.panels ? solar(plane(x + 0.08, x1 - 0.08, y1 - 0.08, low + 0.07, y + 0.1, high + 0.03), w, d) : path('art-tiles', [0.25, 0.5, 0.75].map((k) => line(roof(0, k), roof(1, k))).join('')));
    },
    house([x, y, w, d], item) {
      const e = eaves(house);
      const wall = (len, door) => steps(house.floors).flatMap((k) => row(len).filter((u, i, all) => !(door && k === 0 && i === Math.floor(all.length / 2))).map((u) => [u - 0.36, u + 0.36, 0.48 + k * storey(house), 1.06 + k * storey(house)]));
      const [wallL, wallR] = [(u, z) => P(x + u, y + d, z), (u, z) => P(x + w, y + u, z)];
      const doorOn = (at, len) => { const u = row(len)[Math.floor(row(len).length / 2)]; return poly('art-door', [at(u - 0.32, 0.05), at(u + 0.32, 0.05), at(u + 0.32, 1.02), at(u - 0.32, 1.02)]) + path('art-shine', area([at(u - 0.2, 0.62), at(u + 0.2, 0.62), at(u + 0.2, 0.9), at(u - 0.2, 0.9)])); };
      const body = box(x, y, x + w, y + d, e, 'art-house') + path('art-plinth', line(P(x, y + d, 0.06), P(x + w, y + d, 0.06)) + line(P(x + w, y + d, 0.06), P(x + w, y, 0.06)))
        + path('art-joints', steps(house.floors - 1).map((k) => line(P(x, y + d, 0.2 + (k + 1) * storey(house)), P(x + w, y + d, 0.2 + (k + 1) * storey(house)))).join(''))
        + windows(wallL, wall(w, front === 'left')) + windows(wallR, wall(d, front === 'right')) + (front === 'left' ? doorOn(wallL, w) : front === 'right' ? doorOn(wallR, d) : '');
      if (house.roof === 'flat') {
        return body + box(x - 0.15, y - 0.15, x + w + 0.15, y + d + 0.15, e + 0.16, 'art-parapet', e - 0.02) + flat('art-flat', x + 0.05, y + 0.05, x + w - 0.05, y + d - 0.05, e + 0.14) + box(x + 0.4, y + 0.4, x + 0.8, y + 0.8, e + 0.6, 'art-chimney', e + 0.14)
          + (item.panels ? steps(Math.max(1, Math.floor((d - 0.3) / 1.3))).map((i) => y + 0.25 + i * 1.3).map((v) => solar(plane(x + w * 0.28, x + w - 0.3, v + 0.95, e + 0.18, v + 0.1, e + 0.5), w * 0.66, 0.8)).join('') : '');
      }
      // The ridge runs along the longer side: u goes along it, v from the back edge to the front one.
      const long = w >= d;
      const [U, V] = long ? [w, d] : [d, w];
      const Q = (u, v, z) => (long ? P(x + u, y + v, z) : P(x + v, y + u, z));
      const r = e + rise(item);
      const on = (k, lift = 0.05) => between(e - 0.13, r, k) + lift;
      const slope = (k) => between(V + 0.2, V / 2, k);
      const edge = (v) => poly('art-roof is-back', [Q(U + 0.2, v, e - 0.08), Q(U + 0.2, V / 2, r + 0.05), Q(U + 0.2, V / 2, r - 0.09), Q(U + 0.2, v, e - 0.22)]);
      const chimney = (z0, z1, m, cls) => { const [a, b] = long ? [x + 0.95, y + V * 0.37] : [x + V * 0.37, y + 0.95]; return box(a - m, b - m, a + m, b + m, z1, cls, z0); };
      const [px, py] = Q(U, V / 2, e + rise(item) * 0.35);
      return body + chimney(r - 0.6, r + 0.42, 0.2, 'art-chimney') + chimney(r + 0.42, r + 0.5, 0.25, 'art-chimney is-cap')
        + poly(`art-house wall-${long ? 'r' : 'l'}`, [Q(U, 0, e), Q(U, V, e), Q(U, V / 2, r)]) + `<ellipse class="art-window is-round" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" rx="7" ry="9"/>` + edge(-0.22) + edge(V + 0.22)
        + poly('art-roof', [Q(-0.2, V + 0.2, on(0)), Q(U + 0.2, V + 0.2, on(0)), Q(U + 0.2, V / 2, on(1)), Q(-0.2, V / 2, on(1))])
        + path('art-tiles', steps(7).map((i) => (i + 1) / 8).map((k) => line(Q(-0.2, slope(k), on(k)), Q(U + 0.2, slope(k), on(k)))).join('')) + path('art-ridge', line(Q(-0.2, V / 2, on(1)), Q(U + 0.2, V / 2, on(1)))) + path('art-gutter', line(Q(-0.2, V + 0.22, on(0, 0.03)), Q(U + 0.2, V + 0.22, on(0, 0.03))))
        + (item.panels ? solar((u, v) => { const k = between(0.16, 0.84, v); return Q(between(U * 0.3, U * 0.95, u), slope(k), on(k, 0.09)); }, U * 0.65, V * 0.55) : '');
    },
  };

  const standing = items.filter((item) => !lying.includes(item.kind));
  // A parasol on a terrace, unless something stands there.
  items.filter((item) => item.kind === 'terrace').forEach(({ id, pos }) => {
    const table = { id: `${id}-table`, kind: 'table', layer: 'up', pos: [pos[0] + pos[2] / 2 - 0.5, pos[1] + pos[3] / 2 - 0.5, 1, 1] };
    if (isFree(standing.concat(items.filter((i) => i.kind === 'pool')), table, table.pos)) standing.push(table);
  });
  const show = (item) => {
    const room = item.room && roomOf(item.room);
    const art = draw[item.kind](item.pos, item);
    if (!room) return art;
    const [x, y, w, d] = item.pos;
    const glow = room.on && (lying.includes(item.kind) || item.kind === 'carport') ? flat('art-glow', x, y, x + w, y + d) : '';
    return `<g class="art-room${room.on ? ' is-on' : ''}" data-action="room" data-arg="${esc(item.room)}">${lying.includes(item.kind) ? art + glow : glow + art}</g>`;
  };
  const small = ({ kind, pos: [x, y] }) => ({ tree: oval('art-shade', x + 0.5, y + 0.5, 7, 0, 21, 8), cypress: oval('art-shade', x + 0.5, y + 0.5, 5, 0, 13, 5), bush: oval('art-shade', x + 0.5, y + 0.5, 4, -1, 18, 7), table: oval('art-shade', x + 0.5, y + 0.5, 4, 2, 30, 12) }[kind] || '');
  const shadows = path('art-shade', standing.filter((item) => ['house', 'wing', 'shed', 'carport', 'solar'].includes(item.kind)).map((item) => shade(item.pos, Math.min(2, heightOf(house, item) * 0.6))).join('')) + standing.map(small).join('');
  return poly('art-ground-l', [P(0, Y), P(X, Y), P(X, Y, -0.5), P(0, Y, -0.5)]) + poly('art-ground-r', [P(X, 0), P(X, Y), P(X, Y, -0.5), P(X, 0, -0.5)]) + flat('art-ground', 0, 0, X, Y)
    + lying.flatMap((kind) => items.filter((item) => item.kind === kind)).map(show).join('') + shadows + backToFront(standing).map(show).join('');
}

/**
 * The drawing. `shown` are the callouts on it: what a house does not have (a
 * battery, watering) is not drawn either, and no line leads to nothing. A
 * drawing without callouts has no lines to them. roomOf(id): the linked room as { name, on, status }, so it can be
 * opened from here and lights up with its lamps.
 */
export function propertyArt(label, house, shown = Object.keys(anchors(house)), callouts = true, roomOf = () => null) {
  const sc = scene(house);
  const { P, H, items } = sc;
  const spots = sc.anchors;
  const has = (key) => shown.includes(key) && Boolean(spots[key]);
  const [sx, sy] = SUN;
  const sun = `<circle class="art-sun-halo" cx="${sx}" cy="${sy}" r="46"/><circle class="art-sun" cx="${sx}" cy="${sy}" r="22"/>
    <path class="art-sun-rays" d="M${sx},${sy - 34}v-10M${sx},${sy + 34}v10M${sx - 34},${sy}h-10M${sx + 34},${sy}h10M${sx - 24},${sy - 24}l-7,-7M${sx + 24},${sy - 24}l7,-7M${sx - 24},${sy + 24}l-7,7M${sx + 24},${sy + 24}l7,7"/>`;
  const leaders = !callouts ? '' : Object.keys(spots).filter(has).map((key) => spots[key]).map(({ at, chip }) => `<path class="art-leader" d="${line(at, chip)}"/><circle class="art-leader-dot" cx="${at[0].toFixed(1)}" cy="${at[1].toFixed(1)}" r="3"/>`).join('');
  const names = items.map((item) => {
    const room = item.room && roomOf(item.room);
    if (!room && !item.label) return '';
    const [x, y] = groundSpot(sc, item);
    const at = `data-style="left:${percent(x, W)};top:${percent(y, H)}"`;
    const name = esc(item.label || room.name);
    return room ? `<button type="button" class="plan-link${room.on ? ' is-on' : ''}" ${at} aria-label="${[name, room.status].filter(Boolean).join(', ')}" ${act('room', item.room)}><span class="plan-tag">${room.on ? icon('bulb') : ''}${name}</span></button>`
      : `<span class="plan-tag" ${at}>${name}</span>`;
  }).join('');

  // Only what flows: the sun to everything with panels, the panels to the battery, the water through the gardens.
  const panels = items.filter(hasPanels);
  const sunlight = has('solar') ? panels.map((item) => panelSpot(sc, item)).map(([px, py]) => path('art-flow', `M${sx - 14},${sy + 28}Q${((sx + px) / 2 + 24).toFixed(1)},${((sy + py) / 2 + 26).toFixed(1)} ${px.toFixed(1)},${py.toFixed(1)}`)).join('') : '';
  const store = has('solar') && panels.length && has('battery') ? path('art-flow is-store', line(spots.solar.at, spots.battery.at)) : '';
  const beds = items.filter((item) => item.water).map(({ pos: [x, y, w, d] }) => (w >= d ? [P(x + 0.35, y + d / 2), P(x + w - 0.35, y + d / 2)] : [P(x + w / 2, y + 0.35), P(x + w / 2, y + d - 0.35)]));
  const water = has('zone_01') || has('zone_02') ? path('art-water', beds.map(([a, b]) => line(a, b)).join('')) : '';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${drawing(sc, has, roomOf)}${leaders}${sun}</svg><svg class="art-moving" viewBox="0 0 ${W} ${H}" aria-hidden="true">${sunlight}${store}${water}</svg>${names}`;
}

export function chipStyle(house, key) {
  const { anchors: spots, H } = scene(house);
  return `left:${percent(spots[key].chip[0], W)};top:${percent(spots[key].chip[1], H)}`;
}
