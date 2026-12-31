import test from 'node:test';
import assert from 'node:assert/strict';
import { addTimer, cleanTimers, leftText, MAX_TIMERS, moreTime, ready, stopTimer } from '../../app/frontend/js/timers.js';
import { isBlocked } from '../../app/frontend/js/lock.js';
import { TYPE_SIZES } from '../../app/frontend/js/start.js';
import { readyScreen } from '../../app/frontend/js/views/timer.js';
import { LAYOUTS, render, setup } from './helpers.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

test('a timer is kept as the time it ends, so a reload changes nothing', () => {
  const list = addTimer(addTimer([], 10, ' Pasta ', NOW), 3, '', NOW);
  assert.deepEqual(list, [{ id: 1, end: NOW + 10 * MIN, min: 10, name: 'Pasta' }, { id: 2, end: NOW + 3 * MIN, min: 3, name: '' }]);
  assert.deepEqual(cleanTimers(JSON.parse(JSON.stringify(list)), NOW + MIN), list);
  assert.deepEqual(stopTimer(list, 1).map(({ id }) => id), [2]);
});

test('the time left never says 0:00 while it still runs', () => {
  assert.deepEqual([600_000, 61_000, 60_001, 500, 0, -5000, 3_845_000].map((left) => leftText(NOW + left, NOW)), ['10:00', '1:01', '1:01', '0:01', '0:00', '0:00', '1:04:05']);
});

test('more time counts from the end of one that runs, and from now for one that is ready', () => {
  const list = addTimer([], 5, '', NOW);
  assert.equal(moreTime(list, 1, 1, NOW)[0].end, NOW + 6 * MIN);
  assert.equal(moreTime(list, 1, 5, NOW + 20 * MIN)[0].end, NOW + 25 * MIN);
  assert.equal(moreTime(list, 9, 5, NOW)[0].end, list[0].end);
});

test('ready: the first one first, and only what is over', () => {
  const list = [5, 3, 30].reduce((all, min) => addTimer(all, min, '', NOW), []);
  assert.deepEqual(ready(list, NOW + 6 * MIN).map(({ id }) => id), [2, 1]);
  assert.deepEqual(ready(list, NOW), []);
});

test('nothing broken comes back from storage, nor what was ready long ago', () => {
  const good = { id: 1, end: NOW + MIN, min: 1, name: '' };
  assert.deepEqual(cleanTimers([good, { ...good }, { id: 2, end: NOW - 59 * MIN, min: 1 }, { id: 3, end: NOW - 61 * MIN, min: 1 }, { id: 4, end: 'x', min: 1 }, { id: 5, end: NOW + 25 * 60 * MIN, min: 1 }, null], NOW).map(({ id }) => id), [1, 2]);
  for (const raw of [null, {}, 'x', 7]) assert.deepEqual(cleanTimers(raw, NOW), []);
  assert.equal(cleanTimers([{ ...good, name: 'x'.repeat(99) }], NOW)[0].name.length, 24);
  const many = Array.from({ length: 9 }).reduce((all) => addTimer(all, 1, '', NOW), []);
  assert.equal(many.length, MAX_TIMERS);
  for (const min of [0, -1, 1.5, NaN]) assert.deepEqual(addTimer([], min, '', NOW), []);
});

test('a locked device can use its timers: they change nothing in the house', () => {
  for (const name of ['timer', 'timer-name', 'timer-add', 'timer-more', 'timer-stop', 'timer-ok']) assert.ok(!isBlocked({ scope: 'all' }, true, name), name);
});

test('the start screen shows what runs, the sheet starts, adds to and stops one', () => {
  const now = Date.now();
  const timers = [{ id: 1, end: now + 600_000, min: 10, name: '<b>Pasta' }, { id: 2, end: now + 60_000, min: 1, name: '' }];
  for (const lang of ['nl', 'en']) {
    for (const layout of LAYOUTS) {
      assert.match(render({ lang, state: { layout } }), /data-action="timer"/, `${lang}/${layout}`);
      const home = render({ lang, state: { layout, timers } });
      assert.ok(home.indexOf('data-timer="2"') > 0 && home.indexOf('data-timer="2"') < home.indexOf('data-timer="1"'), 'the first one that ends comes first');
      const sheet = render({ lang, state: { layout, timing: true, timers } });
      for (const part of ['data-action="timer-add" data-arg="10"', 'data-action="timer-more" data-arg="1:1"', 'data-action="timer-stop" data-arg="2"', '&lt;b&gt;Pasta']) assert.ok(sheet.includes(part), part);
      assert.ok(!sheet.includes('<b>Pasta'));
    }
  }
  const full = Array.from({ length: MAX_TIMERS }, (_, i) => ({ id: i + 1, end: now + 60_000, min: 1, name: '' }));
  assert.ok(!render({ state: { timing: true, timers: full } }).includes('data-action="timer-add"'), 'no more than the most');
});

test('ready: the screen names it and offers five minutes more; several at once only "seen"', () => {
  const { c } = setup();
  const one = readyScreen(c, [{ id: 3, end: NOW, min: 5, name: 'Tea' }]);
  assert.match(one, /Tea is ready/);
  assert.match(one, /data-arg="3:5"/);
  const two = readyScreen(c, [{ id: 3, end: NOW, min: 5, name: 'Tea' }, { id: 4, end: NOW, min: 9, name: '' }]);
  assert.match(two, /Tea is ready<br>Timer of 9 min is ready/);
  assert.ok(!two.includes('timer-more'));
});

test('the text size is chosen per device, in the settings', () => {
  const html = render({ state: { settings: true, type: 'large' } });
  for (const size of TYPE_SIZES) assert.match(html, new RegExp(`aria-pressed="${size === 'large'}" data-action="type-size" data-arg="${size}"`), size);
});
