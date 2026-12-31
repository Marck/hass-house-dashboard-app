// Solar power that goes back to the grid: said after a minute of enough, and not with every cloud.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sunLeft } from '../../app/frontend/js/sunleft.js';

const T = 1_000_000;

test('after a minute of 500 watts or more, until it is under 200', () => {
  let was = sunLeft(null, { grid: -900, solar: 2000 }, T);
  assert.equal(was.on, false, 'not at the first reading');
  was = sunLeft(was, { grid: -700, solar: 2000 }, T + 61_000);
  assert.deepEqual([was.on, was.watts], [true, 700]);
  was = sunLeft(was, { grid: -250, solar: 900 }, T + 70_000);
  assert.equal(was.on, true, 'a cloud');
  was = sunLeft(was, { grid: -150, solar: 700 }, T + 80_000);
  assert.equal(was.on, false);
  was = sunLeft(sunLeft(was, { grid: -900, solar: 2000 }, T + 90_000), { grid: 30, solar: 100 }, T + 100_000);
  assert.equal(was.from, null, 'the minute starts anew');
});

test('only the sun: not what a battery gives, and nothing without a meter', () => {
  assert.equal(sunLeft(null, { grid: -3000, solar: 0 }, T).watts, 0);
  assert.equal(sunLeft(null, { grid: -3000, solar: 800 }, T).watts, 800);
  assert.equal(sunLeft(null, { grid: -800, solar: null }, T).watts, 800, 'a house whose panels are not measured apart');
  for (const grid of [null, undefined, NaN, 1200]) assert.deepEqual(sunLeft({ on: true, from: 1 }, { grid, solar: 500 }, T), { on: false, watts: 0, from: null });
});
