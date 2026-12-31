import test from 'node:test';
import assert from 'node:assert/strict';
import { demoAir, readAir } from '../../app/frontend/js/air.js';
import { dayLine } from '../../app/frontend/js/charts.js';
import { LAYOUTS, render } from './helpers.js';

const STEP = 900_000;

test('only a day that can be drawn is taken from the answer', () => {
  const line = { from: 0, values: [1, null, 2] };
  assert.deepEqual(readAir({ step: STEP, series: { a: line, b: { from: 0, values: [null, null] }, c: { from: 'x', values: [1, 2] }, d: { from: 0, values: [1, 'x'] }, e: null, f: { from: 0, values: [1] } } }), { a: { ...line, step: STEP } });
  for (const body of [null, {}, { step: 0, series: {} }, { step: STEP, series: null }, { step: STEP, series: 'x' }]) assert.equal(readAir(body), null);
});

test('the line leaves a gap where nothing was measured, and a small change is no mountain', () => {
  assert.equal((dayLine([20, 20.1, null, 20.2, 20.1], { least: 2 }).match(/M/g) || []).length, 2);
  const heights = [...dayLine([20, 20.2], { least: 2 }).matchAll(/,([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(Math.abs(heights[0] - heights[1]) < 8, String(heights));
  assert.ok(!dayLine([20, 20, 20]).includes('NaN'));
});

test('a room shows what its sensors measure now, with the last 24 hours where they are known', () => {
  for (const lang of ['nl', 'en']) {
    for (const layout of LAYOUTS) {
      const html = render({ lang, state: { layout, room: 'room_07' }, tweak: (cfg, d) => { d.airLines = demoAir([{ id: 'temp_07', kind: 'temp', value: 19 }, { id: 'humidity_07', kind: 'humidity', value: 52 }]); } });
      assert.equal((html.match(/class="tile air-row"/g) || []).length, 3, 'temperature, humidity and CO2');
      assert.equal((html.match(/chart-day/g) || []).length, 2, 'the one without a day has only its value');
      assert.match(html, /1[.,]260/);
      assert.match(html, lang === 'nl' ? /een raam open helpt/ : /opening a window helps/);
    }
  }
  assert.ok(!render({ state: { room: 'room_08' } }).includes('air-row'), 'only a temperature without its day is in the head already');
});

test('the made-up day of the demo ends with the value of now', () => {
  const [line] = Object.values(demoAir([{ id: 'x', kind: 'humidity', value: 47 }]));
  assert.equal(line.values.length, 96);
  assert.equal(line.values.at(-1), 47);
});
