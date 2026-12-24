// Nothing says its state by colour alone: a line has its own pattern, a room that needs attention a mark and words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomSummary } from '../../app/frontend/js/model.js';
import { roomStatusText } from '../../app/frontend/js/art/floorplan.js';
import { setup, render } from './helpers.js';

const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');

test('each kind of line on the network map has its own pattern', () => {
  const dash = (cls) => (css.match(new RegExp(`^\\.link\\.${cls} \\{[^}]*stroke-dasharray: ([^;]+);`, 'm')) || [])[1] || 'solid';
  const kinds = ['band-wired', 'band-g5', 'band-g24', 'band-unknown', 'band-zb', 'is-mesh'];
  assert.equal(new Set(kinds.map(dash)).size, kinds.length);
});

test('the legend draws the lines of the map', () => {
  const html = render({ state: { view: 'network' } });
  for (const cls of ['band-wired', 'band-g5', 'band-g24', 'band-unknown', 'band-zb']) assert.match(html, new RegExp(`class="line"[^>]*><path class="link ${cls}"`));
});

test('a room that needs attention has a mark on the plan and says why', () => {
  const { c } = setup();
  const rooms = Object.keys(c.d.rooms).filter((id) => roomSummary(c.d, id).attention);
  assert.ok(rooms.length);
  for (const id of rooms) assert.ok(roomStatusText(c, id).length, `${id} gives no reason`);
  assert.match(render(), /pin-badge is-attn"><svg/);
});
