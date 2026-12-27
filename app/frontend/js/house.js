// The house on the Energy screen: a plot seen from above with everything on it
// where the household put it. The front, with the door, is the bottom edge.
// The automatic layout is a made-up house. Pure, so it runs in tests.
import { PART_SIZES, freeSpot, gridPos, isFree, nudged, resized, settle } from './plan.js';

export const HOUSE_CHOICES = { floors: [1, 2, 3], roof: ['gable', 'flat'] };
/** What can be added, with its first size. */
export const PLOT_SIZES = {
  garden: [4, 2], terrace: [3, 2], path: [4, 1], pool: [3, 2], tree: [1, 1], cypress: [1, 1], bush: [1, 1], hedge: [4, 1],
  wing: [2.5, 2.5], shed: [2, 2], carport: PART_SIZES.carport, solar: [3, 1.5],
};
export const PLOT_KINDS = Object.keys(PLOT_SIZES);
/** Always there once, whatever is stored. The battery and the generator only show when the house has them. */
const FIXTURES = { house: [5, 3], battery: [1, 1], generator: [1, 1] };
const GROUND = ['garden', 'terrace', 'path'];
const ONE_SIZE = ['tree', 'cypress', 'bush', 'battery', 'generator'];
const ROOFED = ['house', 'wing', 'shed', 'carport'];
export const PLOT_MAX = 40;

export const isFixture = (kind) => Object.keys(FIXTURES).includes(kind);
export const canHavePanels = (kind) => ROOFED.includes(kind);
export const hasPanels = (item) => item.kind === 'solar' || Boolean(item.panels);
export const canHaveWater = (kind) => kind === 'garden';
/** What can be a room of the household: a place with devices of its own. The house itself is all of them. */
export const canHaveRoom = (kind) => ['garden', 'terrace', 'path', 'pool', 'wing', 'shed', 'carport'].includes(kind);

const START = [
  ['house', [2, 1.5, 5, 3]], ['wing', [7, 2, 2.5, 2.5]], ['shed', [10, 7, 2, 2], 'panels'], ['battery', [9, 8, 1, 1]], ['generator', [8, 8, 1, 1]],
  ['garden', [1, 7.5, 3.5, 2], 'water'], ['garden', [5.5, 6.5, 2.5, 1], 'water'], ['path', [1.5, 5, 8.5, 1]], ['path', [8, 6, 2, 3.5]],
  ['cypress', [0.5, 0.5, 1, 1]], ['tree', [10, 0.5, 1, 1]], ['cypress', [11.5, 2, 1, 1]], ['tree', [0.5, 2.5, 1, 1]], ['bush', [11, 4, 1, 1]],
  ['cypress', [0.5, 6, 1, 1]], ['tree', [12, 5, 1, 1]], ['bush', [4.5, 9, 1, 1]], ['tree', [6, 9, 1, 1]], ['bush', [11, 9.5, 1, 1]], ['bush', [1.5, 9.5, 1, 1]],
];
const idOf = (n) => `item_${String(n).padStart(2, '0')}`;
/** The automatic layout: the arrangement the drawing has always had. */
export function defaultHouse() {
  const items = START.map(([kind, pos, extra], i) => ({ id: idOf(i + 1), kind, label: '', pos: [...pos], panels: extra === 'panels', water: extra === 'water' }));
  settle(items);
  return { floors: 2, roof: 'gable', turn: 0, items };
}
const arrangement = ({ turn, items }) => JSON.stringify([turn, items]);
export const isArranged = (house) => arrangement(house) !== arrangement(defaultHouse());
/** Back to the automatic layout. How many floors and which roof is no layout, so that stays. */
export const autoHouse = (house) => ({ ...defaultHouse(), floors: house.floors, roof: house.roof });

/** For the rules of the grid: what lies on the ground does not get in the way of what stands on it. */
export const plotItems = (house) => house.items.map((item) => ({ ...item, pos: [...item.pos], layer: GROUND.includes(item.kind) ? 'ground' : 'up' }));
const keep = (house, items) => items.forEach((item, i) => { house.items[i].pos = item.pos; });

/** isRoom: whether the household has that room; a link to one that is gone is dropped. */
export function normalizeHouse(raw, clean = (label) => String(label ?? ''), isRoom = () => true) {
  const base = defaultHouse();
  if (!raw || typeof raw !== 'object') return base;
  const out = { turn: [0, 1, 2, 3].includes(raw.turn) ? raw.turn : 0 };
  Object.assign(out, Object.fromEntries(Object.keys(HOUSE_CHOICES).map((key) => [key, HOUSE_CHOICES[key].includes(raw[key]) ? raw[key] : base[key]])));
  if (!Array.isArray(raw.items)) return { ...out, items: base.items };
  const seen = new Set();
  out.items = raw.items.slice(0, PLOT_MAX).flatMap((item) => {
    const pos = item && gridPos(item.pos);
    if (!pos || !/^item_\d{2,4}$/.test(item.id) || seen.has(item.id) || !(PLOT_KINDS.includes(item.kind) || isFixture(item.kind))) return [];
    if (isFixture(item.kind) && seen.has(item.kind)) return [];
    seen.add(item.id).add(item.kind);
    const size = ONE_SIZE.includes(item.kind) ? [1, 1] : pos.slice(2);
    return [{ id: item.id, kind: item.kind, label: clean(item.label), pos: [pos[0], pos[1], ...size], panels: canHavePanels(item.kind) && item.panels === true, water: canHaveWater(item.kind) && item.water === true,
      ...(canHaveRoom(item.kind) && typeof item.room === 'string' && isRoom(item.room) ? { room: item.room } : {}) }];
  });
  // Two things in one place: the second one goes where there is room, the rest stays as it was.
  const placed = [];
  plotItems(out).forEach((item, i) => {
    if (!isFree(placed, item, item.pos)) item.pos = freeSpot(placed, item, item.pos.slice(2));
    placed.push(item);
    out.items[i].pos = item.pos;
  });
  Object.keys(FIXTURES).filter((kind) => !seen.has(kind)).forEach((kind) => addItem(out, kind));
  return settle(out.items) ? out : { ...out, items: base.items };
}

export function addItem(house, kind) {
  const size = PLOT_KINDS.includes(kind) ? PLOT_SIZES[kind] : FIXTURES[kind];
  if (!size || !(PLOT_KINDS.includes(kind) || isFixture(kind)) || house.items.length >= PLOT_MAX + 3) return null;
  let n = 1;
  while (house.items.some((item) => item.id === idOf(n))) n += 1;
  const item = { id: idOf(n), kind, label: '', pos: [0, 0, ...size], panels: false, water: false };
  const items = plotItems({ items: [...house.items, item] });
  const added = items.pop();
  added.pos = freeSpot(items, added, size);
  if (!settle([...items, added])) return null;
  keep(house, items);
  item.pos = added.pos;
  house.items.push(item);
  return item.id;
}

function change(house, id, find) {
  const items = plotItems(house);
  const item = items.find((i) => i.id === id);
  const pos = item && find(items, item);
  if (!pos || pos.join() === item.pos.join() || !isFree(items, item, pos)) return false;
  item.pos = pos;
  if (!settle(items)) return false;
  keep(house, items);
  return true;
}
export const canResize = (kind) => !ONE_SIZE.includes(kind);
export const placeItem = (house, id, raw) => change(house, id, (items, item) => { const pos = gridPos(raw); return pos && !canResize(item.kind) ? [pos[0], pos[1], 1, 1] : pos; });
export const stepItem = (house, id, step) => change(house, id, (items, item) => nudged(items, item, step) || (canResize(item.kind) ? resized(items, item, step) : null));
export function plotFree(house, id, pos) {
  const items = plotItems(house);
  const item = items.find((i) => i.id === id);
  return Boolean(item) && isFree(items, item, pos);
}

export function removeItem(house, id) {
  const at = house.items.findIndex((item) => item.id === id && !isFixture(item.kind));
  if (at < 0) return false;
  house.items.splice(at, 1);
  settle(house.items);
  return true;
}

export function linkRoom(house, id, roomId) {
  const item = house.items.find((i) => i.id === id && canHaveRoom(i.kind));
  if (!item || (item.room || '') === (roomId || '')) return false;
  if (roomId) item.room = roomId;
  else delete item.room;
  return true;
}

/** One choice: floors, roof, the side it is seen from, the panels on one roof or the watering of one garden. */
export function setHouse(house, key, value) {
  if (Object.keys(HOUSE_CHOICES).includes(key)) {
    const pick = HOUSE_CHOICES[key].find((v) => String(v) === String(value));
    if (pick === undefined || pick === house[key]) return false;
    house[key] = pick;
    return true;
  }
  if (key === 'turn') house.turn = (house.turn + 1) % 4;
  else if (key === 'panels' || key === 'water') {
    const item = house.items.find((i) => i.id === value && (key === 'panels' ? canHavePanels : canHaveWater)(i.kind));
    if (!item) return false;
    item[key] = !item[key];
  } else return false;
  return true;
}

/** The plot as seen from the chosen side: a quarter turn each time. front: the wall with the door. */
export function turned(house) {
  let items = plotItems(house);
  let [w, h] = [0, 1].map((axis) => Math.max(...items.map(({ pos }) => pos[axis] + pos[axis + 2])));
  for (let i = 0; i < house.turn; i += 1) {
    const width = w;
    items = items.map((item) => ({ ...item, pos: [item.pos[1], width - item.pos[0] - item.pos[2], item.pos[3], item.pos[2]] }));
    [w, h] = [h, w];
  }
  return { items, w, h, front: ['left', 'right', '', ''][house.turn] };
}
