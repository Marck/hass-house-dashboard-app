// A floor the household arranged itself: where its rooms are, and the parts that
// are no room of Home Assistant (a terrace, the stairs). Positions are
// [x, y, width, depth] on a grid seen from above. Pure, so it runs in tests.

/** What a floor can have besides rooms, with the size a new one starts with. */
export const PART_SIZES = {
  terrace: [4, 2], balcony: [3, 1], garden: [5, 3], pool: [3, 2], stairs: [1, 2], hallway: [2, 3], carport: [3, 2.5], shed: [2, 2],
};
export const PLAN_PARTS = Object.keys(PART_SIZES);
export const PARTS_MAX = 20;
/**
 * How a room can look: as an ordinary room or as one of the parts. Without a choice the name of its Home Assistant
 * area decides. Stairs stand in a room, so they stay a part: their lamps belong to that room.
 */
export const ROOM_LOOKS = ['room', ...PLAN_PARTS.filter((kind) => kind !== 'stairs')];
const OUTSIDE = ['terrace', 'balcony', 'garden', 'pool', 'carport'];
/** Whether a room with that look is outside; null: the look does not say (a shed goes by its name). */
export const lookOutside = (look) => (OUTSIDE.includes(look) ? true : ['room', 'hallway'].includes(look) ? false : null);
export const LOOK_ICONS = { terrace: 'sun', balcony: 'sun', garden: 'tree', pool: 'drop', hallway: 'stairs', carport: 'car', shed: 'home' };
/** What lies lower than the floor of the house: everything that is no room, hallway or balcony. */
export const liesLow = (kind) => !['room', 'hallway', 'balcony'].includes(kind);
export const GRID = 0.5;
export const MIN_SIZE = 1;
export const MAX_SIZE = 14;
/** The whole floor, rooms and parts together, stays within this many units. */
export const SPAN = 24;

const snap = (v) => Math.round(v / GRID) * GRID;
const between = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A position on the grid, or null when it is none. It may start left of or above the floor; settle() moves the floor along. */
export function gridPos(v) {
  if (!Array.isArray(v) || v.length < 4 || !v.slice(0, 4).every((n) => Number.isFinite(n) && Math.abs(n) <= SPAN * 2)) return null;
  return [snap(v[0]), snap(v[1]), between(snap(v[2]), MIN_SIZE, MAX_SIZE), between(snap(v[3]), MIN_SIZE, MAX_SIZE)];
}

/** The generated layout on the grid. Edges are rounded, not sizes, so rooms that touch still touch. */
export function onGrid([x, y, w, h]) {
  const [left, top] = [snap(x), snap(y)];
  return [left, top, Math.max(MIN_SIZE, snap(x + w) - left), Math.max(MIN_SIZE, snap(y + h) - top)];
}

const EPS = 1e-6;
export const overlaps = (a, b) => a[0] < b[0] + b[2] - EPS && b[0] < a[0] + a[2] - EPS && a[1] < b[1] + b[3] - EPS && b[1] < a[1] + a[3] - EPS;

const layerOf = (item) => item.layer || (item.kind === 'stairs' ? 'up' : 'ground');
/** Stairs stand in a room or a hallway, a tree in a garden; what is in the same layer never overlaps. items: [{ id, kind, pos, layer? }]. */
export const isFree = (items, item, pos) => !items.some((o) => o.id !== item.id && layerOf(o) === layerOf(item) && overlaps(o.pos, pos));

const far = (items, axis) => Math.max(0, ...items.map(({ pos }) => pos[axis] + pos[axis + 2]));

/** A free place for a new item: a gap in the floor, or else in front of it. Stairs go in the back corner of a room. */
export function freeSpot(items, item, [w, h]) {
  const [maxX, maxY] = [far(items, 0), far(items, 1)];
  for (let y = 0; y + h <= maxY + EPS; y += GRID) {
    for (let x = 0; x + w <= maxX + EPS; x += GRID) {
      if (isFree(items, item, [x, y, w, h])) return [x, y, w, h];
    }
  }
  return [0, maxY, w, h];
}

/** Move the floor so that it starts at 0, 0 again. False when it has become too large. */
export function settle(items) {
  const [x, y] = [Math.min(...items.map((i) => i.pos[0])), Math.min(...items.map((i) => i.pos[1]))];
  items.forEach((i) => { i.pos = [i.pos[0] - x, i.pos[1] - y, i.pos[2], i.pos[3]]; });
  return far(items, 0) <= SPAN && far(items, 1) <= SPAN;
}

const STEP = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
/** The next free place in that direction: a step, or past whatever is in the way. */
export function nudged(items, item, dir) {
  const step = STEP[dir];
  if (!step) return null;
  for (let n = 1; n <= SPAN / GRID; n += 1) {
    const pos = [item.pos[0] + step[0] * n * GRID, item.pos[1] + step[1] * n * GRID, item.pos[2], item.pos[3]];
    if (isFree(items, item, pos)) return pos;
  }
  return null;
}

const SIZE = { wider: [1, 0], narrower: [-1, 0], deeper: [0, 1], shallower: [0, -1] };
/** One step larger or smaller, or null when there is no room for that. */
export function resized(items, item, how) {
  const step = SIZE[how];
  if (!step) return null;
  const pos = gridPos([item.pos[0], item.pos[1], item.pos[2] + step[0] * GRID, item.pos[3] + step[1] * GRID]);
  return pos.join() !== item.pos.join() && isFree(items, item, pos) ? pos : null;
}

/**
 * Drawing order for blocks seen from the front corner: what is behind first.
 * By position alone a long block would cover a small one in front of it.
 */
export function backToFront(items) {
  const behind = ({ pos: a, kind }, { pos: b, kind: other }) => {
    if (overlaps(a, b)) return other === 'stairs' && kind !== 'stairs'; // the stairs stand on that floor
    const inX = a[0] + a[2] <= b[0] + EPS;
    const inY = a[1] + a[3] <= b[1] + EPS;
    return (inX && !(b[1] + b[3] <= a[1] + EPS)) || (inY && !(b[0] + b[2] <= a[0] + EPS));
  };
  const left = [...items].sort((a, b) => (a.pos[0] + a.pos[1]) - (b.pos[0] + b.pos[1]));
  const out = [];
  while (left.length) {
    const at = left.findIndex((i) => !left.some((o) => o !== i && behind(o, i)));
    out.push(left.splice(Math.max(0, at), 1)[0]);
  }
  return out;
}
