import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layoutFloor, ROW_WIDTH } from '../../app/frontend/js/art/planlayout.js';
import { layoutNetwork, trunkPath } from '../../app/frontend/js/art/netlayout.js';
import { netModel } from '../../app/frontend/js/model.js';
import { rng } from '../../app/frontend/js/util.js';
import { setup } from './helpers.js';

const EPS = 1e-6;
const overlap = (a, b) => a[0] < b[0] + b[2] - EPS && b[0] < a[0] + a[2] - EPS && a[1] < b[1] + b[3] - EPS && b[1] < a[1] + a[3] - EPS;

function assertFloor(rooms) {
  rooms.forEach((r, i) => {
    assert.ok(r.geom[2] > 0 && r.geom[3] > 0);
    assert.ok(r.geom[0] >= -EPS && r.geom[0] + r.geom[2] <= ROW_WIDTH + EPS, 'a room sticks out of the row');
    rooms.slice(i + 1).forEach((other) => assert.ok(!overlap(r.geom, other.geom), 'rooms overlap'));
  });
  // Reading order (row by row, left to right) is the configured order.
  const order = [...rooms].sort((a, b) => a.geom[1] - b.geom[1] || a.geom[0] - b.geom[0]);
  assert.deepEqual(order, rooms);
}

test('the generated floor plan never overlaps and keeps the room order', () => {
  const { d } = setup();
  d.floors.forEach((fl) => assertFloor(fl.rooms.map((id) => d.rooms[id])));

  const rand = rng(42);
  for (let run = 0; run < 200; run += 1) {
    const rooms = Array.from({ length: 1 + Math.floor(rand() * 14) }, () => ({ size: [1 + Math.round(rand() * 60) / 10, 1 + Math.round(rand() * 30) / 10] }));
    layoutFloor(rooms);
    assertFloor(rooms);
  }
  assert.doesNotThrow(() => layoutFloor([]));
});

test('the network map never overlaps device cards, at any width or view', () => {
  const { d, cfg } = setup();
  ['all', 'unifi', 'zigbee'].forEach((view) => {
    ['site_01', 'site_02'].forEach((site) => {
      [600, 720, 900, 1000, 1280, 1600].forEach((width) => {
        const model = netModel(d, cfg, view, site);
        const L = layoutNetwork(model, width);
        const cards = model.devices.map((v) => L.cards[v.id]);
        assert.ok(cards.every(Boolean), 'every device has a card');
        assert.ok(model.nodes.every((n) => L.nodes[n.id]), 'every node has a position');
        cards.forEach((a, i) => {
          assert.ok(a.x >= 0 && a.x + a.w <= L.W + EPS && a.y >= 0 && a.y + a.h <= L.H + EPS, `${view} ${site} ${width}: card outside the map`);
          cards.slice(i + 1).forEach((b) => assert.ok(!overlap([a.x, a.y, a.w, a.h], [b.x, b.y, b.w, b.h]), `${view} ${site} ${width}: cards overlap`));
        });
      });
    });
  });
});

test('the line between two network points passes beside the names under them', () => {
  const { d, cfg } = setup();
  const model = netModel(d, cfg, 'all', 'site_01');
  const half = Number(readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8').match(/\n\.node \{[^}]* width: (\d+)px/)[1]) / 2 - 4; // a name has 4 px of its own background around it
  // Points every few pixels along the path: straight pieces and the two bends.
  const sample = (path) => {
    const n = path.match(/-?[\d.]+/g).map(Number);
    const [x0, y0, x1, cx, cy, ex, ey, y1, dx, dy, fx, fy, x2] = n;
    const bend = (a, b, c) => Array.from({ length: 21 }, (_, i) => i / 20).map((t) => [0, 1].map((k) => (1 - t) ** 2 * a[k] + 2 * (1 - t) * t * b[k] + t * t * c[k]));
    const line = (a, b) => Array.from({ length: 101 }, (_, i) => i / 100).map((t) => [0, 1].map((k) => a[k] + (b[k] - a[k]) * t));
    return [...line([x0, y0], [x1, y0]), ...bend([x1, y0], [cx, cy], [ex, ey]), ...line([ex, ey], [ex, y1]), ...bend([ex, y1], [dx, dy], [fx, fy]), ...line([fx, fy], [x2, fy])];
  };
  [600, 720, 900, 1000, 1280, 1600].forEach((width) => {
    const L = layoutNetwork(model, width);
    const main = L.nodes[L.mainId];
    const lane = (link) => { const n = model.nodes.find((v) => v.link === link); return Number(trunkPath(main, { ...L.nodes[n.id], y: main.y + 300 }, link === 'mesh').match(/Q([\d.]+)/)[1]); };
    assert.ok(lane('mesh') - lane('wired') >= 6, 'a wireless link and a cable each have their own lane');
    model.nodes.filter((n) => n.link).forEach((node) => {
      const to = L.nodes[node.id];
      const points = sample(trunkPath(main, to, node.link === 'mesh'));
      assert.deepEqual([points[0], points[points.length - 1]].map((q) => q.map(Math.round)), [main, to].map((q) => [q.x, q.y].map(Math.round)));
      [main, to].forEach((at) => points.forEach(([x, y]) => assert.ok(!(Math.abs(x - at.x) < half && y > at.y + at.r && y < at.y + at.r + 74), `${width}: a line behind a name`)));
    });
  });
});
