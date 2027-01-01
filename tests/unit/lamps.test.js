// Lamps on their own place in the floor plan: where they are kept, how they are hung in the floor editor, and
// the buttons they become in the drawing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edit, normalizeConfig, parseConfig, serializeConfig } from '../../app/frontend/js/config.js';
import { draggedLamp } from '../../app/frontend/js/drag.js';
import { isBlocked } from '../../app/frontend/js/lock.js';
import { lampStepped } from '../../app/frontend/js/views/plangrid.js';
import { render, setup } from './helpers.js';

const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
const bulbs = (html) => html.match(/<(button|span)[^>]*class="bulb[^>]*>/g) || [];
const bulbOf = (html, name) => bulbs(html).find((tag) => tag.includes(`, ${name}`));
const only = (lamps) => (cfg) => Object.keys(cfg.rooms).forEach((id) => {
  delete cfg.rooms[id].lamps;
  if (id === 'room_01' && lamps) cfg.rooms[id].lamps = lamps;
});

test('a place is two parts of the room, from 0 to 1; anything else is left out', () => {
  const { d, cfg } = setup({ tweak: only() });
  const kept = (lamps) => {
    cfg.rooms.room_01.lamps = lamps;
    return normalizeConfig(cfg, d).rooms.room_01.lamps;
  };
  assert.deepEqual(kept({ 'light.a': [0.123, 1], 'light.b': [0, 0.5] }), { 'light.a': [0.12, 1], 'light.b': [0, 0.5] });
  [[1.2, 0], [-0.1, 0], [0.5], ['0.5', 0.5], [NaN, 0], null, 'x', { 0: 1, 1: 1 }].forEach((at) => assert.equal(kept({ 'light.a': at }), undefined, JSON.stringify(at)));
  assert.equal(kept({ '<img>': [0, 0], 'Light.A': [0, 0] }), undefined, 'only names of entities');
  [null, [], 'x', 5, {}].forEach((lamps) => assert.equal(kept(lamps), undefined));
  const many = kept(Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`light.l${i}`, [0, 0]])));
  assert.ok(Object.keys(many).length < 100, 'a room does not hold hundreds of them');
  // Through a file and back.
  cfg.rooms.room_01.lamps = { light_01: [0.3, 0.4] };
  assert.deepEqual(parseConfig(serializeConfig(cfg), d).rooms.room_01.lamps, { light_01: [0.3, 0.4] });
});

test('hanging, moving and taking away', () => {
  const { cfg } = setup({ tweak: only() });
  assert.equal(edit.placeLamp(cfg, 'room_01', 'light_01', null), false, 'it was not there');
  assert.ok(edit.placeLamp(cfg, 'room_01', 'light_01', [0.5, 0.78]));
  assert.equal(edit.placeLamp(cfg, 'room_01', 'light_01', [0.501, 0.779]), false, 'the same place is no change');
  assert.ok(edit.placeLamp(cfg, 'room_01', 'light_01', [-3, 9]));
  assert.deepEqual(cfg.rooms.room_01.lamps, { light_01: [0, 1] }, 'it stays in its room');
  assert.equal(edit.placeLamp(cfg, 'room_77', 'light_01', [0, 0]), false);
  assert.equal(edit.placeLamp(cfg, 'room_01', 'light_01', [NaN, 0]), false);
  assert.ok(edit.placeLamp(cfg, 'room_01', 'light_01', null));
  assert.ok(!('lamps' in cfg.rooms.room_01), 'nothing is left behind');
});

test('a drag and a step keep a lamp inside its room', () => {
  const room = [2, 1, 4, 3];
  assert.deepEqual(draggedLamp([3, 2], 1, 0.5, room), [4, 2.5]);
  assert.deepEqual(draggedLamp([3, 2], -9, 9, room), [2, 4]);
  ['left', 'up', 'down', 'right'].forEach((dir) => {
    let at = [0.5, 0.5];
    for (let i = 0; i < 50 && at; i += 1) {
      const to = lampStepped(at, room, dir);
      if (!to) break;
      assert.ok(to.every((v) => v >= 0 && v <= 1) && to.join() !== at.join());
      at = to;
    }
    assert.equal(lampStepped(at, room, dir), null, `${dir}: against the wall`);
  });
  const [there] = [lampStepped([0.5, 0.5], room, 'right')];
  assert.deepEqual(lampStepped(there, room, 'left'), [0.5, 0.5], 'and back again');
});

test('on the plan: a button per lamp with a place, the small dot for the others', () => {
  const lamps = { light_01: [0.1, 0.9], light_02: [0.9, 0.1] };
  const html = render({ tweak: (cfg, d) => { only(lamps)(cfg); ['light_01', 'light_02', 'light_03'].forEach((id) => { d.lights[id].on = true; }); d.lights.light_02.on = false; d.switches.switch_01.on = true; } });
  assert.equal(bulbs(html).length, 2);
  const [left, right] = ['Lamp left', 'Lamp right'].map((name) => bulbOf(html, name));
  assert.ok(left.includes('is-on') && left.includes('aria-pressed="true"') && left.includes('data-action="light" data-arg="light_01"'), left);
  assert.ok(right.includes('is-off') && right.includes('aria-pressed="false"'), right);
  assert.equal((html.match(/class="plan-glow"/g) || []).length, 1, 'light falls around the one that is on');
  const dots = (page) => (page.match(/class="plan-lamp"/g) || []).length;
  const none = render({ tweak: (cfg, d) => { only()(cfg); ['light_01', 'light_03'].forEach((id) => { d.lights[id].on = true; }); d.lights.light_02.on = false; d.switches.switch_01.on = true; } });
  assert.equal(bulbs(none).length, 0);
  assert.equal(dots(none) - dots(html), 1, 'a lamp with a button has no dot as well');
  // A lamp that hangs in no room of this floor, or that is gone, is not drawn.
  assert.equal(bulbs(render({ tweak: only({ light_99: [0, 0], light_gone: [0, 0] }) })).length, 0);
  assert.equal(bulbs(render({ state: { layout: 'phone' }, tweak: only(lamps) })).length, 0, 'a phone has a list, not the drawing');
});

test('a lamp that may not be switched is only drawn; one that does not answer says so', () => {
  const html = render({ tweak: (cfg, d) => { only({ light_01: [0.1, 0.9] })(cfg); cfg.entities.light_01 = { readOnly: true }; d.switches.switch_01.on = true; d.lights.light_01.on = true; } });
  assert.match(bulbOf(html, 'Lamp left'), /^<span class="bulb is-on" role="img" aria-label="[^"]*, Lamp left, on"/);
  const away = render({ tweak: (cfg, d) => { only({ light_01: [0.1, 0.9] })(cfg); d.switches.switch_01.on = true; d.lights.light_01.reachable = false; } });
  assert.match(bulbOf(away, 'Lamp left'), /is-unavailable.*aria-disabled="true"/);
  // It is the same action as in the room itself, so the lock, the rights and the question beforehand are the same.
  assert.equal(isBlocked('view', true, 'light'), true);
});

test('lamps next to each other, or next to the button of the room, do not cover each other', () => {
  const width = (tag) => Number(/width:max\(24px, min\(44px, ([\d.]+)%\)\)/.exec(tag)[1]);
  const at = (lamps) => render({ tweak: only(lamps) });
  const apart = at({ light_01: [0, 1], light_02: [1, 0] });
  const close = at({ light_01: [0, 1], light_02: [0.05, 1] });
  assert.ok(width(bulbOf(close, 'Lamp left')) < 3 && width(bulbOf(apart, 'Lamp left')) > 5, `${bulbOf(close, 'Lamp left')} ${bulbOf(apart, 'Lamp left')}`);
  assert.ok(width(bulbOf(at({ light_01: [0.5, 0.52] }), 'Lamp left')) < 2, 'on top of the name of the room');
});

test('the floor editor: the lamps of the chosen room, to drag and as buttons', () => {
  const page = (state, tweak = only({ light_01: [0.5, 0.5] })) => render({ state: { planEdit: true, planItem: 'room_01', ...state }, tweak });
  const marks = (html) => html.match(/<button[^>]*class="ed-lamp[^>]*>/g) || [];
  const html = page({});
  assert.equal(marks(html).length, 1);
  assert.match(marks(html)[0], /data-drag="lamp"/);
  assert.equal((html.match(/data-action="lamp-pick"/g) || []).length, 4, 'one on the grid, and the three lamps of the room');
  assert.ok(html.includes('aria-label="Hang Lamp right on the floor plan"') && !html.includes('aria-label="Hang Lamp left'), 'only what does not hang there yet');
  assert.ok(!html.includes('data-action="lamp-step"') && !html.includes('data-action="lamp-off"'));
  const chosen = page({ planLamp: 'light_01' });
  assert.equal((chosen.match(/data-action="lamp-step"/g) || []).length, 4);
  assert.ok(chosen.includes('aria-label="Lamp left: Take off the plan"') && marks(chosen)[0].includes('is-on'));
  assert.ok(!page({ planLamp: 'light_02' }).includes('data-action="lamp-step"'), 'without a place there is nothing to move');
  assert.equal(marks(page({ planItem: 'room_02' }, only({ light_01: [0, 0] }))).length, 0);
  assert.ok(!page({ planItem: null }).includes('ed-lamps'));
  // A tablet that locks itself during a drag does not store the drop.
  assert.match(main, /lamp\(id, at\) \{\s+if \(!s\.planEdit \|\| s\.locked \|\| /);
});
