// What the household arranges itself: the floor plan, the home cards and the house on the Energy screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOME_PLACES, edit, homePlace, normalizeConfig, parseConfig, planItems, roomOfArea, serializeConfig } from '../../app/frontend/js/config.js';
import { applyConfig, outsideLights } from '../../app/frontend/js/model.js';
import { LOOK_ICONS, PARTS_MAX, PLAN_PARTS, ROOM_LOOKS, SPAN, backToFront, gridPos, isFree, nudged, onGrid, overlaps, resized, settle } from '../../app/frontend/js/plan.js';
import { HOUSE_CHOICES, PLOT_KINDS, PLOT_MAX, addItem, canHavePanels, canHaveRoom, canResize, defaultHouse, isArranged, isFixture, normalizeHouse, placeItem, plotFree, plotItems, removeItem, setHouse, stepItem, turned } from '../../app/frontend/js/house.js';
import { anchors, propertyArt } from '../../app/frontend/js/art/property.js';
import { cardAfter, draggedPos, dropsBefore } from '../../app/frontend/js/drag.js';
import { nameSpot, planFree } from '../../app/frontend/js/views/plangrid.js';
import { LAYOUTS, render, setup } from './helpers.js';

const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
const count = (html, re) => (html.match(re) || []).length;
const floorOf = (cfg) => cfg.floors[0];
const anyOverlap = (items) => items.some((a) => !isFree(items, a, a.pos));
const reload = (cfg, d) => normalizeConfig(JSON.parse(serializeConfig(cfg)), d);

test('grid: positions snap to half units; anything that is no position is refused', () => {
  assert.deepEqual(gridPos([0.2, 1.3, 2.26, 0.2]), [0, 1.5, 2.5, 1]);
  assert.equal(gridPos([0, 0, 99 - 60, 3])[2], 14, 'no part is larger than this');
  [null, 'x', [1, 2, 3], [1, 2, 3, NaN], [1, 2, 3, '4'], [1e9, 0, 1, 1], { 0: 1 }].forEach((v) => assert.equal(gridPos(v), null, JSON.stringify(v)));
  const [a, b] = [onGrid([0, 0, 2.7, 3]), onGrid([2.7, 0, 3.1, 3])];
  assert.equal(a[0] + a[2], b[0], 'rooms that touched still touch');
});

test('grid: a step goes to the next free place, also past what is in the way, and nothing ever overlaps', () => {
  const items = [{ id: 'a', kind: 'room', pos: [0, 0, 2, 2] }, { id: 'b', kind: 'room', pos: [2, 0, 3, 2] }, { id: 's', kind: 'stairs', pos: [0, 0, 1, 2] }];
  assert.deepEqual(nudged(items, items[0], 'right'), [5, 0, 2, 2], 'past b');
  assert.deepEqual(nudged(items, items[1], 'right'), [2.5, 0, 3, 2], 'one step');
  assert.equal(resized(items, items[0], 'wider'), null, 'b is there');
  assert.deepEqual(resized(items, items[0], 'deeper'), [0, 0, 2, 2.5]);
  assert.equal(resized(items, { ...items[0], pos: [0, 0, 1, 1] }, 'narrower'), null, 'not smaller than one unit');
  assert.ok(isFree(items, items[2], [2, 0, 1, 2]), 'stairs stand in a room');
  assert.ok(!isFree([...items, { id: 't', kind: 'stairs', pos: [2, 0, 1, 2] }], items[2], [2, 1, 1, 2]), 'but not on other stairs');
  assert.ok(!overlaps([0, 0, 1, 1], [1, 0, 1, 1]), 'touching is not overlapping');
});

test('grid: the floor starts at 0, 0 after something went to its left, and has a largest size', () => {
  const items = [{ pos: [-2, 1, 2, 2] }, { pos: [0, 0, 3, 3] }];
  assert.ok(settle(items));
  assert.deepEqual(items.map((i) => i.pos), [[0, 1, 2, 2], [2, 0, 3, 3]]);
  assert.ok(!settle([{ pos: [0, 0, 2, 2] }, { pos: [SPAN, 0, 2, 2] }]));
});

test('drawing order: what stands behind comes first, and the stairs come after their floor', () => {
  const order = (...items) => backToFront(items.map(([id, pos, kind = 'room']) => ({ id, pos, kind }))).map((i) => i.id).join('');
  assert.equal(order(['front', [0, 3, 6, 1]], ['back', [4, 0, 2, 3]]), 'backfront', 'a long block in front of a small one');
  assert.equal(order(['s', [1, 1, 1, 2], 'stairs'], ['r', [0, 0, 4, 4]]), 'rs');
  assert.equal(order(['c', [4, 0, 2, 2]], ['b', [2, 0, 2, 2]], ['a', [0, 0, 2, 2]]), 'abc');
});

test('parts: every kind can be added, named, moved, resized and removed, and all of it survives a reload', () => {
  const { d, cfg } = setup();
  const fl = floorOf(cfg);
  assert.equal(fl.parts, undefined);
  const ids = PLAN_PARTS.map((kind) => edit.addPart(cfg, d, fl.id, kind));
  assert.equal(new Set(ids).size, PLAN_PARTS.length);
  assert.ok(!anyOverlap(planItems(cfg, d, fl)), 'each got a free place');
  assert.ok(edit.renamePart(cfg, ids[0], '  Back <b> '));
  assert.ok(edit.stepItem(cfg, d, ids[0], 'down'));
  assert.ok(edit.stepItem(cfg, d, fl.rooms[0], 'left'), 'a room moves the same way');
  assert.ok(!anyOverlap(planItems(cfg, d, fl)));
  const again = reload(cfg, d);
  assert.deepEqual(again.floors, cfg.floors);
  assert.deepEqual(again.rooms, cfg.rooms);
  ids.forEach((id) => assert.ok(edit.removePart(cfg, id)));
  assert.equal(floorOf(cfg).parts, undefined, 'nothing is left behind');
  assert.ok(!edit.removePart(cfg, 'part_99') && !edit.renamePart(cfg, 'part_99', 'x') && !edit.addPart(cfg, d, fl.id, 'castle') && !edit.addPart(cfg, d, 'floor_99', 'pool'));
});

test('parts: a full floor takes no more, and a drop on something else is refused', () => {
  const { d, cfg } = setup();
  const fl = floorOf(cfg);
  let last = null;
  for (let i = 0; i < PARTS_MAX; i += 1) last = edit.addPart(cfg, d, fl.id, 'hallway') || last;
  assert.ok(fl.parts.length <= PARTS_MAX && fl.parts.length > 5);
  if (fl.parts.length === PARTS_MAX) assert.equal(edit.addPart(cfg, d, fl.id, 'pool'), null);
  const [a, b] = planItems(cfg, d, fl);
  const before = JSON.stringify(cfg);
  assert.ok(!planFree(cfg, d, a.id, b.pos) && !edit.placeItem(cfg, d, a.id, b.pos));
  assert.ok(!edit.placeItem(cfg, d, a.id, ['x']) && !edit.placeItem(cfg, d, 'room_99', [0, 0, 2, 2]) && !planFree(cfg, d, 'room_99', [0, 0, 2, 2]));
  assert.ok(!edit.placeItem(cfg, d, a.id, [SPAN + 2, 0, 3, 3]), 'the floor would be too large to draw');
  assert.equal(JSON.stringify(cfg), before, 'a refused change changes nothing');
  assert.ok(planFree(cfg, d, last, planItems(cfg, d, fl).find((i) => i.id === last).pos));
});

test('automatic layout: rooms go back to the generated places, parts stay without overlapping them', () => {
  const { d, cfg } = setup();
  const fl = floorOf(cfg);
  const generated = JSON.stringify(planItems(cfg, d, fl));
  const id = edit.addPart(cfg, d, fl.id, 'terrace');
  for (let i = 0; i < 6; i += 1) edit.stepItem(cfg, d, fl.rooms[1], 'down');
  assert.ok(edit.autoPlan(cfg, d, fl.id));
  applyConfig(d, cfg);
  assert.ok(fl.parts.some((p) => p.id === id) && !anyOverlap(planItems(cfg, d, fl)));
  edit.removePart(cfg, id);
  edit.autoPlan(cfg, d, fl.id);
  applyConfig(d, cfg);
  assert.equal(JSON.stringify(planItems(cfg, d, fl)), generated);
});

test('a stored configuration from before, or a damaged one, still gives a normal floor plan', () => {
  const { d, cfg } = setup();
  const raw = JSON.parse(serializeConfig(cfg));
  delete raw.places;
  delete raw.house;
  const old = normalizeConfig(raw, d);
  assert.deepEqual([old.places, old.house], [{}, defaultHouse()]);
  raw.places = { lights: 'moon', week: 'left', nothing: 'top' };
  raw.house = { floors: 99, roof: 'thatch', sheds: '1', pool: 'yes', panels: ['roof', 'moon', 'roof'] };
  raw.floors[0].parts = [{ id: 'part_01', kind: 'pool', pos: [0, 0, 2, 2], label: 'x'.repeat(500) }, { id: 'part_01', kind: 'pool', pos: [0, 0, 2, 2] }, { id: '<b>', kind: 'pool', pos: [0, 0, 2, 2] }, { id: 'part_02', kind: 'bomb', pos: [0, 0, 2, 2] }, { id: 'part_03', kind: 'pool', pos: 'here' }, null];
  raw.rooms[raw.floors[0].rooms[0]].pos = [0, 'a', 1, 1];
  const fixed = normalizeConfig(raw, d);
  assert.deepEqual(fixed.places, { week: 'left' });
  assert.deepEqual(fixed.house, defaultHouse());
  assert.deepEqual(fixed.floors[0].parts.map((p) => [p.id, p.kind, p.label.length <= 40]), [['part_01', 'pool', true]]);
  assert.equal(fixed.rooms[fixed.floors[0].rooms[0]].pos, undefined);
  assert.ok(parseConfig(serializeConfig(fixed), d));
  applyConfig(d, fixed);
});

test('home cards: every card can go to every place, before any other card, and reset puts them back', () => {
  const { d, cfg } = setup();
  assert.deepEqual(cfg.places, {}, 'only what differs from the default is stored');
  HOME_PLACES.forEach((place) => {
    edit.placeCard(cfg, 'home', 'week', place, 'music');
    assert.equal(homePlace(cfg, 'week'), place);
    assert.equal(cfg.cards.home.indexOf('week') + 1, cfg.cards.home.indexOf('music'), place);
  });
  assert.deepEqual([HOME_PLACES[HOME_PLACES.length - 1], cfg.places], ['below', {}], 'back in its default place, so nothing is stored');
  assert.equal(new Set(cfg.cards.home).size, cfg.cards.home.length);
  assert.ok(!edit.placeCard(cfg, 'home', 'week', 'attic') && !edit.placeCard(cfg, 'home', 'nothing', 'top') && !edit.placeCard(cfg, 'energy', 'battery', 'left'));
  assert.ok(edit.placeCard(cfg, 'energy', 'ev', '', null) === false, 'a hidden card has no place');
  edit.placeCard(cfg, 'home', 'week', 'left', null);
  edit.resetCards(cfg, d);
  assert.deepEqual(cfg.places, {});
});

test('home cards: left, right or both sides on a wide screen; one side on a smaller one; no card is ever lost', () => {
  const view = (places, state) => render({ state: { layout: 'desktop', ...state }, tweak: (cfg) => { cfg.places = places; } });
  const all = setup().cfg.cards.home;
  const cards = (html) => [...html.matchAll(/class="card-slot slot-(\w+)/g)].map((m) => m[1]).sort();
  const cases = [{}, { lights: 'left' }, { lights: 'left', music: 'left' }, { lights: 'below', music: 'top' }, { week: 'left', tonight: 'right', irrigation: 'top' }];
  cases.forEach((places) => LAYOUTS.forEach((layout) => [true, false].forEach((roomy) => [true, false].forEach((editing) => {
    assert.deepEqual(cards(view(places, { layout, roomy, edit: editing })), [...all].sort(), JSON.stringify([places, layout, roomy, editing]));
  }))));
  assert.match(view({ lights: 'left' }), /home-split has-left has-right is-snug/);
  assert.match(view({ lights: 'left' }, { roomy: false }), /home-split has-right is-snug/, 'one column takes both sides');
  assert.match(view({ lights: 'left', music: 'left' }, { roomy: false }), /home-split has-left is-snug/);
  assert.ok(!view({ lights: 'below', music: 'top' }).includes('home-split'));
  // While editing every place shows, also an empty one, and nothing of that shows afterwards.
  const editing = view({ lights: 'below', music: 'below' }, { edit: true });
  HOME_PLACES.forEach((place) => assert.ok(editing.includes(`data-place="${place}"`), place));
  assert.ok(!view({}).includes('drop-zone') && !view({}).includes('data-drag='));
  // A tablet that locks itself during a drag does not store the drop.
  assert.match(main, /card\(id, place, before\) \{\s+if \(!s\.edit \|\| s\.locked\) return;/);
  assert.match(main, /plan\(id, pos\) \{\s+if \(!\(s\.planEdit \|\| s\.houseEdit\) \|\| s\.locked\) return false;/);
});

test('dragging: where a card lands and where a room goes', () => {
  const box = { left: 100, top: 100, width: 200, height: 100 };
  assert.ok(dropsBefore(box, 150, 190, true) && !dropsBefore(box, 250, 110, true), 'side by side: left or right half');
  assert.ok(dropsBefore(box, 290, 110, false) && !dropsBefore(box, 110, 190, false), 'below each other: upper or lower half');
  assert.equal(cardAfter(['a', 'b', 'c'], 'b', true, 'a'), 'b');
  assert.equal(cardAfter(['a', 'b', 'c'], 'b', false, 'a'), 'c');
  assert.equal(cardAfter(['a', 'b', 'c'], 'b', false, 'c'), null, 'the dragged card itself does not count');
  assert.deepEqual(draggedPos([1, 1, 2, 2], 0.7, -0.2, false), [1.5, 1, 2, 2]);
  assert.deepEqual(draggedPos([1, 1, 2, 2], -9, 1.1, true), [1, 1, 1, 3]);
});

test('floor editor: rooms and parts on the grid, with buttons for everything a drag does', () => {
  const html = render({ state: { planEdit: true, planItem: 'part_01' }, tweak: (cfg, d) => { applyConfig(d, cfg); edit.addPart(cfg, d, cfg.floors[0].id, 'pool'); } });
  const { cfg } = setup();
  assert.equal(count(html, /data-drag="plan"/g), cfg.floors[0].rooms.length + 1);
  assert.equal(count(html, /data-drag="size"/g), 1, 'only the chosen one has a corner');
  ['left', 'right', 'up', 'down', 'wider', 'narrower', 'deeper', 'shallower'].forEach((step) => assert.ok(html.includes(`data-arg="part_01" data-val="${step}"`), step));
  PLAN_PARTS.forEach((kind) => assert.ok(html.includes(`data-val="${kind}"`), kind));
  assert.ok(html.includes('data-input="part-label"') && html.includes('data-action="part-remove"') && html.includes('data-action="plan-auto"'));
  assert.ok(!render({ state: { planEdit: true } }).includes('data-action="plan-auto"'), 'nothing to undo on a generated floor');
  assert.ok(!render({ state: { planEdit: true, locked: true } }).includes('ed-grid'));
});

test('floor plan: each kind of part is drawn, a name shows only when it has one, and it is escaped', () => {
  const draw = (kind, label = '') => render({ tweak: (cfg, d) => { applyConfig(d, cfg); edit.renamePart(cfg, edit.addPart(cfg, d, cfg.floors[0].id, kind), label); } });
  const plain = render();
  PLAN_PARTS.forEach((kind) => assert.notEqual(draw(kind).length, plain.length, kind));
  assert.ok(!draw('terrace').includes('plan-tag'));
  const named = draw('terrace', '<img src=x>');
  assert.ok(named.includes('plan-tag') && named.includes('&lt;img') && !named.includes('<img src=x'));
});

const noOverlap = (house) => { const items = plotItems(house); return items.every((item) => isFree(items, item, item.pos)); };
const only = (house, kinds) => ({ ...house, items: house.items.filter((item) => isFixture(item.kind) || kinds.includes(item.kind)) });
const find = (house, kind) => house.items.find((item) => item.kind === kind);

test('house: the automatic layout is a tidy plot that a reload does not change', () => {
  const house = defaultHouse();
  assert.ok(noOverlap(house) && !isArranged(house));
  assert.deepEqual(normalizeHouse(JSON.parse(JSON.stringify(house))), house);
  assert.deepEqual(normalizeHouse(null), house);
  assert.equal(new Set(house.items.map((item) => item.id)).size, house.items.length);
});

test('house: everything on the plot can be put somewhere else, also in front of and behind the house, and kept', () => {
  const { cfg, d } = setup();
  const id = (kind) => find(cfg.house, kind).id;
  cfg.house = only(cfg.house, ['shed']);
  // The house a bit back, a garden in front of it and one behind it.
  assert.ok(edit.placeHouseItem(cfg, id('house'), [2, 6, 5, 3]));
  const front = edit.addHouseItem(cfg, 'garden');
  const back = edit.addHouseItem(cfg, 'garden');
  const at = (key) => cfg.house.items.find((item) => item.id === key).pos;
  const houseAt = () => find(cfg.house, 'house').pos;
  assert.ok(edit.placeHouseItem(cfg, front, [houseAt()[0], houseAt()[1] + 3, 6, 2]));
  assert.ok(edit.placeHouseItem(cfg, back, [houseAt()[0], houseAt()[1] - 3, 6, 3]));
  assert.ok(at(front)[1] >= houseAt()[1] + houseAt()[3] && at(back)[1] + at(back)[3] <= houseAt()[1]);
  assert.ok(edit.renameHouseItem(cfg, back, 'Example garden') && edit.setHouse(cfg, 'water', back) && edit.setHouse(cfg, 'panels', id('house')));
  assert.deepEqual(parseConfig(serializeConfig(cfg), d).house, cfg.house);
  assert.ok(isArranged(cfg.house));
  edit.setHouse(cfg, 'floors', '3');
  assert.ok(edit.autoHouse(cfg) && !isArranged(cfg.house));
  assert.deepEqual(cfg.house, { ...defaultHouse(), floors: 3 }, 'how many floors is no layout');
});

test('house: a tree may stand in a garden, but two buildings or two gardens never share a place', () => {
  const house = only(defaultHouse(), ['garden', 'tree', 'shed']);
  const [garden, other] = house.items.filter((item) => item.kind === 'garden');
  assert.ok(placeItem(house, find(house, 'tree').id, [garden.pos[0], garden.pos[1], 1, 1]));
  assert.ok(!placeItem(house, find(house, 'shed').id, find(house, 'house').pos) && !plotFree(house, find(house, 'shed').id, find(house, 'house').pos));
  assert.ok(!placeItem(house, other.id, garden.pos) && noOverlap(house));
  assert.ok(!placeItem(house, 'item_99', [0, 0, 1, 1]) && !placeItem(house, garden.id, 'nowhere') && !stepItem(house, garden.id, 'sideways'));
});

test('house: every kind can be added, moved, resized and removed; the house itself stays', () => {
  PLOT_KINDS.forEach((kind) => {
    const house = defaultHouse();
    const id = addItem(house, kind);
    const item = house.items.find((i) => i.id === id);
    assert.ok(item && noOverlap(house), kind);
    assert.ok(['left', 'right', 'up', 'down'].some((step) => stepItem(house, id, step)) && noOverlap(house), kind);
    assert.ok(placeItem(house, id, [16, 14, 3, 2]) && noOverlap(house), kind);
    assert.deepEqual(item.pos.slice(2), canResize(kind) ? [3, 2] : [1, 1], kind);
    assert.equal(stepItem(house, id, 'wider'), canResize(kind), kind);
    assert.ok(removeItem(house, id) && !house.items.includes(item), kind);
  });
  const house = defaultHouse();
  ['house', 'battery', 'generator'].forEach((kind) => assert.ok(!removeItem(house, find(house, kind).id), kind));
  assert.equal(addItem(house, 'constructor'), null);
  const { cfg } = setup();
  assert.equal(edit.addHouseItem(cfg, 'house'), null, 'one house is enough');
  for (let i = 0; i < PLOT_MAX * 2; i += 1) edit.addHouseItem(cfg, 'bush');
  assert.ok(cfg.house.items.length <= PLOT_MAX && noOverlap(cfg.house));
});

test('house: a damaged stored plot gives a normal one', () => {
  const item = (id, kind, pos, more) => ({ id, kind, pos, ...more });
  const start = defaultHouse().items;
  const shed = item('item_02', 'shed', [8, 0, 2, 2], { panels: 'yes', label: 7 });
  const own = normalizeHouse({ floors: 9, roof: 'thatch', turn: 7, items: [item('item_01', 'house', [0, 0, 5, 3]), shed, { ...shed }, item('item_03', 'castle', [0, 5, 1, 1]), item('x', 'tree', [0, 5, 1, 1]), item('item_04', 'house', [0, 5, 5, 3]), item('item_05', 'tree', [0, 5, 4, 4], { panels: true, water: true }), null, item('item_06', 'garden', ['a', 1, 1, 1])] });
  assert.deepEqual([own.floors, own.roof, own.turn], [2, 'gable', 0]);
  assert.deepEqual(own.items.map((i) => i.kind).sort(), ['battery', 'generator', 'house', 'shed', 'tree']);
  assert.deepEqual([find(own, 'tree').pos.slice(2), find(own, 'tree').panels, find(own, 'tree').water, find(own, 'shed').panels, find(own, 'shed').label], [[1, 1], false, false, false, '7']);
  assert.ok(noOverlap(own));
  // Two things in one place: only the second one moves.
  const both = normalizeHouse({ items: [item('item_01', 'house', [0, 0, 5, 3]), item('item_02', 'shed', [1, 1, 2, 2])] });
  assert.deepEqual([find(both, 'house').pos, find(both, 'shed').pos.slice(2), noOverlap(both)], [[0, 0, 5, 3], [2, 2], true]);
  assert.deepEqual(normalizeHouse({ items: 'none' }).items, start);
});

test('house: panels on every roof that can have them, water in every garden, and a line to each', () => {
  const start = defaultHouse();
  const svg = (h) => propertyArt('x', h);
  Object.entries(HOUSE_CHOICES).forEach(([key, values]) => assert.equal(new Set(values.map((value) => svg({ ...start, [key]: value }))).size, values.length, key));
  addItem(start, 'carport');
  assert.ok(setHouse(start, 'panels', find(start, 'shed').id));
  assert.equal(count(svg(start), /art-panel"|art-flow/g), 0, 'no panels, no line');
  const roofs = start.items.filter((item) => canHavePanels(item.kind));
  assert.equal(roofs.length, 4);
  roofs.forEach((item, i) => {
    assert.ok(setHouse(start, 'panels', item.id));
    assert.deepEqual([count(svg(start), /class="art-panel"/g), count(svg(start), /class="art-flow"/g)], [i + 1, i + 1], item.kind);
  });
  addItem(start, 'solar');
  assert.equal(count(svg(start), /class="art-flow"/g), 5, 'panels on the ground');
  const gardens = start.items.filter((item) => item.kind === 'garden');
  assert.ok(gardens.every((item) => item.water) && svg(start).includes('art-water'));
  gardens.forEach((item) => setHouse(start, 'water', item.id));
  assert.ok(!/art-water|art-hose/.test(svg(start)));
  const before = JSON.stringify(start);
  [['floors', '2'], ['floors', '9'], ['roof', 'thatch'], ['constructor', 'x'], ['panels', gardens[0].id], ['water', roofs[0].id], ['panels', 'item_99']].forEach(([key, value]) => assert.ok(!setHouse(start, key, value), `${key} ${value}`));
  assert.equal(JSON.stringify(start), before);
});

test('house: a quarter turn shows the same plot from the next side, and four are a full round', () => {
  const house = defaultHouse();
  const seen = [0, 1, 2, 3].map(() => { const sides = turned(house); setHouse(house, 'turn'); return sides; });
  assert.equal(house.turn, 0);
  assert.deepEqual([seen[1].w, seen[1].h], [seen[0].h, seen[0].w]);
  seen.forEach(({ items, w, h }) => assert.ok(items.every((item) => isFree(items, item, item.pos) && item.pos[0] >= 0 && item.pos[1] >= 0 && item.pos[0] + item.pos[2] <= w && item.pos[1] + item.pos[3] <= h)));
  // Turned, not mirrored: going from the house to the shed to the garden keeps the same direction.
  const way = ({ items }) => { const [a, b, c] = ['house', 'shed', 'garden'].map((kind) => { const [x, y, w, h] = items.find((item) => item.kind === kind).pos; return [x + w / 2, y + h / 2]; }); return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])); };
  assert.deepEqual(seen.map(way), Array(4).fill(way(seen[0])));
  assert.notEqual(way(seen[0]), 0);
  // The front door is on the bottom edge of the plot, which is only in sight from two sides.
  assert.deepEqual([0, 1, 2, 3].map((turn) => count(propertyArt('x', only({ ...house, turn }, [])), /class="art-door"/g)), [1, 1, 0, 0]);
});

/** A plot put together at random, the same one for the same number. */
function anyHouse(seed) {
  let n = seed + 1;
  const pick = (list) => { n = (n * 48271) % 2147483647; return list[n % list.length]; };
  const house = { ...defaultHouse(), floors: pick(HOUSE_CHOICES.floors), roof: pick(HOUSE_CHOICES.roof), turn: pick([0, 1, 2, 3]) };
  house.items = house.items.filter((item) => isFixture(item.kind) || pick([true, false]));
  for (let i = 0; i < 9; i += 1) addItem(house, pick(PLOT_KINDS));
  for (let i = 0; i < 25; i += 1) placeItem(house, pick(house.items).id, [pick([0, 2, 5, 9, 13]) - 2, pick([0, 3, 6, 8, 12]) - 2, pick([1, 2, 3.5, 6]), pick([1, 1.5, 3, 5])]);
  house.items.forEach((item) => ['panels', 'water'].forEach((key) => pick([true, false]) && setHouse(house, key, item.id)));
  return house;
}

test('house: whatever the household puts together, nothing falls outside the drawing and no two callouts share a place', () => {
  let most = 0;
  for (let seed = 0; seed < 250; seed += 1) {
    const h = anyHouse(seed);
    const html = propertyArt('x', h);
    const [, W, H] = /viewBox="0 0 (\d+) (\d+)"/.exec(html).map(Number);
    assert.ok(noOverlap(h) && !/NaN|undefined|Infinity/.test(html), `${seed}`);
    const spots = Object.values(anchors(h));
    spots.forEach(({ at, chip }) => [at, chip].forEach(([x, y]) => assert.ok(x > 0 && x < W && y > 0 && y < H, `${seed}: a line or callout outside`)));
    spots.forEach(({ chip: a }, i) => spots.slice(i + 1).forEach(({ chip: b }) => assert.ok(Math.abs(a[0] - b[0]) > 100 || Math.abs(a[1] - b[1]) > 40, `${seed}: two callouts over each other`)));
    const drawn = [...html.replace(/ [lvh]-?\d[^"]*?(?=[ "])/g, '').matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].filter((m) => !/[lvhm]$/.test(html.slice(m.index - 1, m.index))).map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(drawn.every(([x, y]) => x >= -12 && x <= W + 12 && y >= -1 && y <= H + 1), `${seed}: something is cut off`);
    most = Math.max(most, count(html, /<(?!\/)/g));
  }
  assert.ok(most < 330, `${most} elements is a lot for an old tablet`);
});

test('house: the editor has a grid with buttons for everything a drag does, for who may edit', () => {
  const state = { view: 'energy', houseEdit: true, planItem: 'item_03' };
  LAYOUTS.forEach((layout) => {
    const html = render({ state: { ...state, layout } });
    ['floors', 'roof', 'turn', 'panels'].forEach((key) => assert.ok(html.includes(`data-action="house" data-arg="${key}"`), `${layout} ${key}`));
    PLOT_KINDS.forEach((kind) => assert.ok(html.includes(`data-action="house-add" data-arg="house" data-val="${kind}"`), `${layout} ${kind}`));
    assert.equal(count(html, /data-drag="plan"/g), defaultHouse().items.length, layout);
    ['house-step', 'house-remove'].forEach((action) => assert.ok(html.includes(`data-action="${action}" data-arg="item_03"`), `${layout} ${action}`));
    assert.ok(!html.includes('data-action="house-auto"'), 'the automatic layout needs no way back to itself');
    assert.ok(!render({ state: { ...state, layout, locked: true } }).includes('data-action="house'), layout);
  });
  const moved = render({ state, tweak: (cfg) => { assert.ok(edit.stepHouseItem(cfg, 'item_03', 'right')); } });
  assert.ok(moved.includes('data-action="house-auto"'));
  assert.ok(!render({ state: { ...state, planItem: 'item_01' } }).includes('data-action="house-remove"'), 'the house itself stays');
  // A pool in the chosen garden stays on top of it, or it can no longer be picked.
  const pool = render({ state: { ...state, planItem: 'item_06' }, tweak: (cfg) => { edit.addHouseItem(cfg, 'pool'); } });
  assert.ok(/class="ed-item is-garden is-on"/.test(pool) && /class="ed-item is-pool is-up"/.test(pool));
  const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
  const level = (name) => Number(new RegExp(`\\.ed-item\\.${name} \\{ z-index: (\\d)`).exec(css)[1]);
  assert.ok(level('is-up') > level('is-on'));
  const named = render({ state, tweak: (cfg) => { edit.renameHouseItem(cfg, 'item_03', '<img src=x>'); } });
  assert.ok(named.includes('&lt;img') && !named.includes('<img src=x'));
  assert.ok(!render({ state: { view: 'energy', layout: 'phone' } }).includes('house-edit'), 'a phone starts editing in the top bar');
  assert.ok(!/art-leader/.test(render({ state: { ...state, layout: 'phone' } })), 'a phone has no callouts on the drawing, so no lines to them');
});

test('grid editor: a name moves aside for what stands on it', () => {
  const garden = { id: 'a', kind: 'garden', layer: 'ground', pos: [0, 0, 8, 3] };
  const pool = { id: 'b', kind: 'pool', layer: 'up', pos: [3, 1, 2, 1] };
  assert.deepEqual(nameSpot([garden], garden), [0.5, 0.5]);
  assert.deepEqual(nameSpot([garden, pool], garden), [0.5, 1]);
  assert.deepEqual(nameSpot([garden, pool], pool), [0.5, 0.5]);
  assert.deepEqual(nameSpot([garden, { ...pool, pos: garden.pos }], garden), [0.5, 0.5]);
});

test('house: only the moving lines are in the layer that is redrawn', () => {
  const [still, moving] = propertyArt('x', defaultHouse()).split('<svg class="art-moving"');
  assert.ok(!/art-flow|art-water/.test(still) && /art-flow/.test(moving) && !/polygon|ellipse|circle/.test(moving));
  const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.art-moving \{[^}]*will-change: transform/);
  assert.match(css, /animation: flow [\d.]+s steps\(\d+\) infinite/, 'a smooth line repaints on every frame, all day long on a shared screen');
});

test('house: a drawing without watered gardens shows no zones; that says nothing about real taps', () => {
  const html = (water) => render({ state: { view: 'energy' }, tweak: (cfg) => { cfg.house.items.forEach((item) => { item.water = water && item.kind === 'garden'; }); } });
  assert.equal(count(html(true), /class="callout[ "]/g) - count(html(false), /class="callout[ "]/g), 2);
  assert.ok(!html(false).includes('art-water'));
});

// Links: a part of the floor plan or a thing on the plot is a room of Home Assistant.
const onFloors = (cfg, id) => cfg.floors.filter((fl) => fl.rooms.includes(id)).map((fl) => fl.id);

test('linking a part: the room of that area moves there, with its lamps, and is never there twice', () => {
  const { d, cfg } = setup();
  const fl = floorOf(cfg);
  const lamps = [...d.rooms.room_13.lights];
  assert.ok(lamps.length);
  const part = edit.addPart(cfg, d, fl.id, 'garden');
  const [, , ...rest] = [null, null, ...fl.parts[0].pos];
  assert.deepEqual(roomOfArea(cfg, d, 'area_13'), { id: 'room_13', whole: true });
  assert.deepEqual(edit.linkPart(cfg, d, part, 'area_13', 'Garden'), { id: 'room_13', from: 'floor_03', taken: null });
  applyConfig(d, cfg);
  assert.equal(fl.parts, undefined, 'the drawing is gone, the room took its place');
  assert.deepEqual(onFloors(cfg, 'room_13'), [fl.id]);
  assert.deepEqual(cfg.rooms.room_13.pos, rest, 'in the same spot and size');
  assert.deepEqual([d.rooms.room_13.look, d.rooms.room_13.lights], ['garden', lamps]);
  assert.ok(!anyOverlap(planItems(cfg, d, fl)));
  assert.deepEqual(reload(cfg, d), cfg, 'and it survives a reload');
});

test('linking a part on the floor where the room already is: it goes from its old place to this one', () => {
  const { d, cfg } = setup();
  const outside = cfg.floors[2];
  const part = edit.addPart(cfg, d, outside.id, 'pool');
  assert.ok(edit.renamePart(cfg, part, 'Splash'));
  assert.deepEqual(edit.linkPart(cfg, d, part, 'area_13', 'Garden'), { id: 'room_13', from: outside.id, taken: null });
  applyConfig(d, cfg);
  assert.equal(outside.rooms.filter((id) => id === 'room_13').length, 1);
  assert.equal(cfg.rooms.room_13.label, 'Splash', 'the name the household gave this place');
  const items = planItems(cfg, d, outside);
  assert.ok(!anyOverlap(items));
  assert.deepEqual([0, 1].map((axis) => Math.min(...items.map(({ pos }) => pos[axis]))), [0, 0], 'the floor still starts in its corner');
});

test('linking a part: a new room when the area has none, or is a piece of a larger room, which then loses it', () => {
  const { d, cfg } = setup();
  const fl = floorOf(cfg);
  const add = () => edit.addPart(cfg, d, fl.id, 'terrace');
  // area_15 is linked to the utility room together with area_06.
  assert.deepEqual(roomOfArea(cfg, d, 'area_15'), { id: 'room_06', whole: false });
  const first = edit.linkPart(cfg, d, add(), 'area_15', 'Meters');
  assert.deepEqual([first.from, first.taken], [null, 'room_06']);
  assert.deepEqual([cfg.rooms[first.id].label, cfg.rooms[first.id].areas], ['Meters', ['area_15']]);
  assert.deepEqual(cfg.rooms.room_06.areas, ['area_06'], 'its lamps are not in two places');
  // The carport is linked to an area that is gone, too: that does not make it a larger room.
  const carport = edit.linkPart(cfg, d, add(), 'area_14', 'Carport');
  assert.deepEqual([carport.id, onFloors(cfg, 'room_14')], ['room_14', [fl.id]]);
  assert.ok(edit.removeRoom(cfg, 'room_13'));
  applyConfig(d, cfg);
  const second = edit.linkPart(cfg, d, add(), 'area_13', 'Garden');
  applyConfig(d, cfg);
  assert.ok(d.rooms[second.id].lights.length, 'a room that was removed comes back this way');
  assert.deepEqual(reload(cfg, d), cfg);
});

test('linking a part: stairs, an unknown area and an unknown part change nothing', () => {
  const { d, cfg } = setup();
  const fl = floorOf(cfg);
  const [stairs, shed] = ['stairs', 'shed'].map((kind) => edit.addPart(cfg, d, fl.id, kind));
  const was = serializeConfig(cfg);
  [[stairs, 'area_13'], [shed, 'area_99'], ['part_77', 'area_13'], [shed, 'constructor']].forEach(([part, areaId]) => assert.equal(edit.linkPart(cfg, d, part, areaId, 'X'), null, `${part} ${areaId}`));
  assert.equal(serializeConfig(cfg), was);
});

test('how a room looks: it decides what is outside, by name without a choice, and a damaged one is dropped', () => {
  const { d, cfg } = setup();
  const outside = () => { applyConfig(d, cfg); return outsideLights(d); };
  const before = outside();
  const own = edit.addRoom(cfg, 'floor_01', 'Back');
  edit.linkArea(cfg, own, 'area_02');
  assert.deepEqual(outside(), before, 'a room the household added is inside at first');
  assert.ok(edit.setLook(cfg, own, 'terrace'));
  assert.deepEqual(new Set(outside()), new Set([...before, ...d.rooms[own].lights]));
  assert.ok(!edit.setLook(cfg, own, 'terrace'), 'nothing changed');
  assert.ok(!edit.setLook(cfg, own, 'stairs'));
  edit.setLook(cfg, 'room_13', 'room');
  assert.ok(!outside().includes(d.rooms.room_13.lights[0]), 'a garden room is inside');
  edit.setLook(cfg, 'room_13', 'shed');
  assert.ok(outside().includes(d.rooms.room_13.lights[0]), 'a shed goes by its name, as before');
  assert.ok(edit.setLook(cfg, own, ''));
  assert.ok(!('look' in cfg.rooms[own]));
  const raw = JSON.parse(serializeConfig(cfg));
  raw.rooms.room_01.look = 'castle';
  assert.equal(normalizeConfig(raw, d).rooms.room_01.look, undefined);
});

test('floor plan: a room is drawn as it looks, opens with a tap in every look, and lights up', () => {
  ROOM_LOOKS.forEach((look) => {
    const draw = (on) => render({ tweak: (cfg, d) => { cfg.rooms.room_02.look = look; Object.keys(d.lights).forEach((id) => { d.lights[id].on = on; }); } });
    const [dark, lit] = [draw(false), draw(true)];
    const group = (html) => html.split('<g class="plan-room').slice(1).find((part) => part.includes('data-arg="room_02">'));
    assert.match(dark, /<button[^>]*data-action="room" data-arg="room_02"/, look);
    assert.notEqual(group(dark), group(lit), `${look} shows its lamps`);
    assert.ok(!dark.includes('undefined') && !dark.includes('NaN'), look);
    if (look !== 'room') assert.ok(LOOK_ICONS[look], look);
    assert.match(group(lit), /class="plan-room[^"]* is-lit"|^[^>]* is-lit"/, look);
  });
});

test('floor editor: a part offers the areas with where their room is now, a room offers its look', () => {
  const state = { planEdit: true, planItem: 'part_01' };
  const html = render({ state, tweak: (cfg, d) => { applyConfig(d, cfg); edit.addPart(cfg, d, 'floor_01', 'garden'); } });
  assert.match(html, /data-input="part-link" data-arg="part_01"/);
  assert.match(html, /<option value="area_13">Garden \(Outside\)<\/option>/);
  assert.match(html, /<option value="area_15">[^<]* \(part of Utility room\)<\/option>/);
  assert.ok(!html.includes('data-input="room-look"'));
  const stairs = render({ state, tweak: (cfg, d) => { applyConfig(d, cfg); edit.addPart(cfg, d, 'floor_01', 'stairs'); } });
  assert.ok(!stairs.includes('data-input="part-link"'));
  const room = render({ state: { planEdit: true, planItem: 'room_01' }, tweak: (cfg) => { cfg.rooms.room_01.look = 'terrace'; } });
  assert.match(room, /data-input="room-look" data-arg="room_01"[^>]*>.*?<option value="terrace" selected>/s);
  assert.ok(!room.includes('data-input="part-link"'));
  assert.match(render({ state: { room: 'room_01', roomCfg: true } }), /data-input="room-look" data-arg="room_01"/, 'also in the settings of the room');
});

const gardenOf = (cfg) => cfg.house.items.find((item) => item.kind === 'garden');
test('house: a garden linked to a room opens it, shows its name and lights up; the drawing alone does not', () => {
  const draw = (on, link = true) => render({ state: { view: 'energy' }, tweak: (cfg, d) => {
    if (link) assert.ok(edit.linkHouseItem(cfg, gardenOf(cfg).id, 'room_13'));
    Object.keys(d.lights).forEach((id) => { d.lights[id].on = on; });
  } });
  const tag = /<button type="button" class="plan-link( is-on)?"[^>]*aria-label="([^"]*)" data-action="room" data-arg="room_13"/;
  const [dark, lit, plain] = [draw(false), draw(true), draw(true, false)];
  assert.equal(tag.exec(dark)[1], undefined);
  assert.equal(tag.exec(lit)[1], ' is-on');
  assert.match(tag.exec(lit)[2], /^Garden, .*light/, 'not by colour alone');
  assert.match(lit, /<g class="art-room is-on" data-action="room" data-arg="room_13">.*?art-glow/s);
  assert.ok(!dark.includes('art-glow'));
  assert.ok(!tag.test(plain) && !plain.includes('art-room'));
});

test('house: links are for places with devices, survive a reload, and go when the room goes', () => {
  const { d, cfg } = setup();
  const kinds = PLOT_KINDS.filter(canHaveRoom);
  assert.ok(['house', 'tree', 'solar', 'battery'].every((kind) => !canHaveRoom(kind)));
  kinds.forEach((kind) => assert.ok(edit.linkHouseItem(cfg, edit.addHouseItem(cfg, kind), 'room_13'), kind));
  assert.ok(!edit.linkHouseItem(cfg, cfg.house.items.find((i) => i.kind === 'house').id, 'room_13'));
  assert.ok(!edit.linkHouseItem(cfg, gardenOf(cfg).id, 'room_99'));
  assert.deepEqual(reload(cfg, d), cfg);
  render({ state: { view: 'energy' }, tweak: (c) => { c.house = cfg.house; } });
  const raw = JSON.parse(serializeConfig(cfg));
  raw.house.items.filter((i) => i.room).slice(0, 2).forEach((item, i) => { item.room = ['room_gone', 'constructor'][i]; });
  assert.equal(normalizeConfig(raw, d).house.items.filter((i) => i.room).length, kinds.length - 2);
  assert.ok(edit.removeRoom(cfg, 'room_13'));
  assert.ok(cfg.house.items.every((i) => !('room' in i)));
});

test('house editor: a garden offers the rooms, a tree does not, and a room opens over the screen it was tapped on', () => {
  const at = (kind) => render({ state: { view: 'energy', houseEdit: true, planItem: defaultHouse().items.find((i) => i.kind === kind).id } });
  assert.match(at('garden'), /data-input="house-room"[^>]*>.*?<option value="room_13">Garden \(Outside\)/s);
  assert.ok(!at('tree').includes('data-input="house-room"'));
  assert.match(render({ state: { view: 'energy', room: 'room_13' } }), /id="sheet-title"[^>]*>Garden/);
  assert.match(main, /const ROOM_VIEWS = \['home', 'energy'\];/);
  assert.ok(!main.includes('go(`#/home/${arg}`)'));
});

test('house: the name of a garden behind the house stands on the garden, not on the roof', () => {
  // Per garden also a small one in its middle, which has nowhere else to go: that is where the middle is.
  const names = (pos) => {
    const [x, y, w, h] = pos;
    const html = render({ state: { view: 'energy' }, tweak: (cfg) => {
      const beds = [{ label: 'Bed', pos }, { label: 'Middle', pos: [x + w / 2 - 0.5, y + h / 2 - 0.5, 1, 1] }].map((bed, i) => ({ id: `item_9${i}`, kind: 'garden', water: false, ...bed }));
      cfg.house.items = cfg.house.items.filter((i) => ['house', 'battery', 'generator'].includes(i.kind)).concat(beds);
      cfg.house.items.find((i) => i.kind === 'house').pos = [4, 5, 5, 3];
    } });
    return ['Bed', 'Middle'].map((name) => new RegExp(`data-style="left:([\\d.]+)%;top:([\\d.]+)%">${name}<`).exec(html).slice(1).map(Number));
  };
  const [front, frontMiddle] = names([4, 9, 5, 2]);
  assert.deepEqual(front, frontMiddle, 'in the middle when nothing stands before it');
  const [back, backMiddle] = names([0, 0, 12, 4]);
  assert.notDeepEqual(back, backMiddle);
  assert.ok(back.every((v) => v > 0 && v < 100));
});
