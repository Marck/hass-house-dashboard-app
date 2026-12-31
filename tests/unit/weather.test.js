// The weather ahead: which hours and days still count, and when it starts or stops raining.
import test from 'node:test';
import assert from 'node:assert/strict';
import { comingDays, comingHours, isWet, rainAhead, readForecast, WEATHER_ICON } from '../../app/frontend/js/weather.js';
import { CONDITIONS } from '../../app/frontend/js/live.js';
import { ICON_NAMES } from '../../app/frontend/js/icons.js';

const NOW = new Date(2026, 5, 1, 12, 20).getTime();
const H = 3_600_000;
const hour = (n, rain = 0, more = {}) => ({ at: new Date(2026, 5, 1, 12 + n).getTime(), condition: 'cloudy', rain, chance: null, temp: 12, ...more });

test('every condition has a picture that exists', () => {
  CONDITIONS.forEach((word) => assert.ok(ICON_NAMES.includes(WEATHER_ICON[word]), word));
});

test('an answer without hours and days is no forecast, and an odd one never throws', () => {
  for (const body of [null, undefined, {}, { hours: 'x', days: 3 }, { hours: [null, { at: 'soon' }], days: [] }]) assert.equal(readForecast(body), null);
  const f = readForecast({ hours: [hour(0)], unit: '°F', rainUnit: 'in', by: 7 });
  assert.deepEqual([f.unit, f.rainUnit, f.by, f.days.length], ['°F', 'in', null, 0]);
});

test('hours: the one that runs stays, also when a source goes by three hours at a time', () => {
  const f = readForecast({ hours: [hour(-3), hour(0), hour(3)] });
  assert.equal(comingHours(f, NOW).length, 2);
  assert.equal(comingHours(f, NOW + 4 * H).length, 1);
  assert.deepEqual(comingHours(null, NOW), []);
});

test('days: today and what comes, whether a source names a day at midnight or at noon', () => {
  const day = (n, at) => ({ at: new Date(2026, 5, 1 + n, at).getTime() });
  for (const at of [0, 12]) assert.equal(comingDays(readForecast({ days: [day(-1, at), day(0, at), day(1, at)] }), NOW).length, 2);
  assert.equal(comingDays(readForecast({ days: Array.from({ length: 9 }, (_, i) => day(i, 0)) }), NOW).length, 6);
});

test('wet: by the amount, else the chance, else the word', () => {
  assert.deepEqual([isWet({ rain: 0.1 }), isWet({ rain: 0.05, chance: 90 }), isWet({ rain: null, chance: 50 }), isWet({ rain: null, chance: 20, condition: 'rainy' }), isWet({ rain: null, chance: null, condition: 'rainy' })], [true, false, true, false, true]);
  assert.equal(isWet({ rain: 0.01 }, 'in'), true, 'a hundredth of an inch is a quarter of a millimetre');
});

test('the rain of the next twelve hours in one fact', () => {
  const say = (...rain) => { const r = rainAhead(comingHours(readForecast({ hours: rain.map((x, i) => hour(i, x)) }), NOW), NOW); return r && [r.kind, r.at && new Date(r.at).getHours()]; };
  assert.deepEqual(say(0, 0, 0, 1, 1, 0), ['from', 15]);
  assert.deepEqual(say(1, 1, 0, 1), ['until', 14]);
  assert.deepEqual(say(...Array(12).fill(0)), ['dry', null]);
  assert.equal(say(0, 0, 0), null, 'a source that stops after three hours says nothing about twelve');
  assert.equal(say(1, 1, 1), null);
  assert.deepEqual(say(...Array(14).fill(2)), ['stays', null]);
  assert.deepEqual(say(...Array(13).fill(0), 4), ['dry', null], 'after twelve hours is not soon');
  assert.equal(rainAhead([], NOW), null);
  assert.equal(rainAhead([hour(0, 0), hour(1, 1, { condition: 'snowy' })], NOW).snow, true);
});
