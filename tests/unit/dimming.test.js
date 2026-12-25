import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { buildLive, applyStates, pickTarget } from '../../app/frontend/js/live.js';
import { toCommand, createPacer, SLIDERS } from '../../app/frontend/js/command.js';
import { isBlocked, defaultLock, kindOf } from '../../app/frontend/js/lock.js';
import { commands } from '../../app/frontend/js/model.js';
import { weekCard, weekStart } from '../../app/frontend/js/views/calendar.js';
import { demoWeek } from '../../app/frontend/js/fixtures/synthetic.js';
import { outageBars } from '../../app/frontend/js/charts.js';
import { COMMANDS } from '../../app/backend/commands.js';
import { LAYOUTS, render, setup } from './helpers.js';

const REGISTRY = {
  floors: [{ id: 'g', name: 'Ground', level: 0 }], areas: [{ id: 'a', name: 'Kitchen', floor: 'g' }], devices: 1,
  entities: ['dim', 'colour', 'plain', 'gone', 'off'].map((n) => ({ id: `light.${n}`, domain: 'light', name: n, area: 'a', hidden: false })),
};
const STATES = {
  'light.dim': { s: 'on', a: { supported_color_modes: ['brightness'], brightness: 120 }, lc: 1 },
  'light.colour': { s: 'on', a: { supported_color_modes: ['color_temp', 'xy'], brightness: 1 }, lc: 1 },
  'light.plain': { s: 'on', a: { supported_color_modes: ['onoff'] }, lc: 1 },
  'light.gone': { s: 'unavailable', a: { supported_color_modes: ['brightness'] }, lc: 1 },
  'light.off': { s: 'off', a: { supported_color_modes: ['brightness'], brightness: null }, lc: 1 },
};
function live() {
  const d = createFixture();
  buildLive(d, REGISTRY, structuredClone(STATES));
  return d;
}
const sliders = (html) => Object.fromEntries([...html.matchAll(/value="(\d+)" aria-label="[^"]*" aria-valuetext="([^"]*)" data-input="dim" data-arg="([^"]+)"/g)].map((m) => [m[3], [Number(m[1]), m[2]]]));

test('which lamps can dim, and how bright they are, comes from Home Assistant', () => {
  const { lights } = live();
  assert.deepEqual(Object.fromEntries(Object.entries(lights).map(([id, l]) => [id.slice(6), [l.dims, l.brightness]])), {
    dim: [true, 47], colour: [true, 1], plain: [false, null], gone: [true, null], off: [true, null],
  });
});

test('a brightness is one command for that lamp, within 1 and 100; nothing for a lamp that cannot dim or is unreachable', () => {
  const d = live();
  const dim = (id, v) => toCommand('dim', `light.${id}`, v, d);
  assert.deepEqual(dim('dim', '35'), { command: 'light.turn_on', entity: 'light.dim', params: { brightness_pct: 35 } });
  assert.deepEqual([dim('dim', '0'), dim('dim', '250'), dim('off', '20.4')].map((c) => c.params.brightness_pct), [1, 100, 20]);
  [['plain', '35'], ['gone', '35'], ['missing', '35'], ['dim', ''], ['dim', 'x']].forEach(([id, v]) => assert.equal(dim(id, v), null, `${id} ${v}`));
  const rule = COMMANDS['light.turn_on'].params.brightness_pct;
  assert.deepEqual([rule.type, rule.min, rule.max], ['integer', 1, 100], 'what the backend accepts');
});

test('the picked brightness stays while the lamp still reports the old one', () => {
  const d = live();
  const done = pickTarget(d, 'light.dim', 80);
  applyStates(d, structuredClone(STATES));
  assert.equal(d.lights['light.dim'].brightness, 80);
  done();
  applyStates(d, structuredClone(STATES));
  assert.equal(d.lights['light.dim'].brightness, 47);
});

test('live, moving the slider does not claim the lamp is on; the demo switches it on', () => {
  const d = live();
  assert.equal(commands.dimLight(d, 'light.off', '30'), true);
  assert.deepEqual([d.lights['light.off'].on, d.lights['light.off'].brightness], [false, 30]);
  ['light.plain', 'light.gone'].forEach((id) => assert.equal(commands.dimLight(d, id, '30'), false, id));
  const demo = setup().d;
  assert.equal(commands.dimLight(demo, 'light_05', '30'), true);
  assert.equal(demo.lights.light_05.on, true);
});

test('a room shows a slider for each lamp that can dim, on or off, and none for the others', () => {
  for (const layout of LAYOUTS) {
    const html = render({ state: { room: 'room_02', layout }, tweak: (cfg, d) => { Object.assign(d.lights.light_04, { on: true, brightness: 47 }); } });
    const shown = Object.entries(sliders(html));
    assert.deepEqual(shown.map(([, [value]]) => value), [47, 1], layout);
    assert.equal(shown[0][1][1], '47%', layout);
    assert.doesNotMatch(shown[1][1][1], /\d/, 'a lamp that is off gives no brightness');
    assert.doesNotMatch(html, /<button[^>]*>(?:(?!<\/button>).)*data-input="dim"/s, 'a slider is never inside the button');
  }
  const gone = render({ state: { room: 'room_02' }, tweak: (cfg, d) => { d.lights.light_04.reachable = false; } });
  assert.equal(Object.keys(sliders(gone)).length, 1, 'an unreachable lamp has no slider');
});

test('a slider let go several times in a row: only the newest value is sent, once the backend takes it', async () => {
  let time = 0;
  const timers = [];
  const sent = [];
  let answer;
  const pace = createPacer({ gapMs: 1100, now: () => time, later: (fn, ms) => timers.push([time + ms, fn]) });
  const move = (id, v) => pace(id, () => { sent.push([time, id, v]); return new Promise((resolve) => { answer = resolve; }); });
  const until = async (t) => {
    time = t;
    timers.splice(0).forEach(([at, fn]) => (at <= t ? fn() : timers.push([at, fn])));
    await new Promise(setImmediate);
  };
  move('a', 10);
  move('a', 20);
  move('b', 5);
  assert.deepEqual(sent, [[0, 'a', 10], [0, 'b', 5]], 'the first at once, another device does not wait');
  await until(2000);
  assert.equal(sent.length, 2, 'nothing while the first is unanswered');
  answer();
  await until(2000);
  assert.equal(sent.length, 2, 'that was the answer for b');
  move('b', 6);
  assert.deepEqual(sent.at(-1), [2000, 'b', 6]);
  answer();
  await until(2500);
  ['7', '8', '9'].forEach((v) => move('b', v));
  await until(3000);
  assert.equal(sent.length, 3, 'within a second of the last one');
  await until(3100);
  assert.deepEqual(sent.at(-1), [3100, 'b', '9']);
  pace.sent('c');
  move('c', 1);
  await until(3200);
  assert.equal(sent.at(-1)[1], 'b', 'a tap on the device counts as well');
  await until(4200);
  assert.deepEqual(sent.at(-1), [4200, 'c', 1]);
  assert.deepEqual(SLIDERS, ['dim', 'volume', 'climate-target']);
});

test('dimming follows the lights in the child lock', () => {
  assert.equal(kindOf('dim'), 'light');
  for (const scope of ['all', 'nolights']) {
    const lock = { ...defaultLock(), enabled: true, scope };
    assert.equal(isBlocked(lock, true, 'dim'), isBlocked(lock, true, 'light'), scope);
  }
});

test('one long word in the calendar may be hyphenated, a title of more words goes to the next line', () => {
  const { c } = setup();
  c.d.week = demoWeek(weekStart(new Date()));
  const html = weekCard(c);
  const titles = [...html.matchAll(/<b( class="is-word")?><span>([^<]+)<\/span><\/b><\/li>/g)];
  assert.ok(titles.some(([, word]) => word) && titles.some(([, word]) => !word));
  titles.forEach(([, word, title]) => assert.equal(Boolean(word), !/\s/.test(title), title));
});

test('the days under the outage chart are text of the page, one per bar', () => {
  const html = outageBars([0, 3, 0], ['Mon', 'Tue', 'Wed']);
  assert.ok(!html.includes('<text'));
  assert.equal((html.match(/<rect/g) || []).length, 3);
  assert.deepEqual([...html.matchAll(/<span>(\w+)<\/span>/g)].map((m) => m[1]), ['Mon', 'Tue', 'Wed']);
});
