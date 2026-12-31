// The weather's forecast (step 8 of the improvements): what the browser gets of it, which weather entity it is of,
// and that a subscription is made again when its entity was gone. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeHa, TOKEN, DATA, STATES } from './fake-ha.js';
import { CONDITIONS, createForecast, shapeDays, shapeHalfDays, shapeHours, weatherOf } from '../../app/backend/forecast.js';
import { createHa } from '../../app/backend/ha.js';
import { CONDITIONS as PAGE } from '../../app/frontend/js/live.js';

const quiet = { info() {}, warn() {}, error() {} };
const NOW = Date.parse('2026-06-01T12:20:00Z');
const hour = (n, more) => ({ datetime: new Date(Date.parse('2026-06-01T12:00:00Z') + n * 3_600_000).toISOString(), condition: 'cloudy', temperature: 15 + n, precipitation: 0, precipitation_probability: 10, wind_speed: 20, ...more });
const day = (n, more) => ({ datetime: new Date(Date.parse('2026-06-01T10:00:00Z') + n * 86_400_000).toISOString(), condition: 'rainy', temperature: 20, templow: 11, precipitation: 3.2, precipitation_probability: 80, uv_index: 4, ...more });

test('the page knows every condition the server lets through', () => {
  assert.deepEqual([...PAGE].sort(), [...CONDITIONS].sort());
});

test('hours: the running one and what comes, sorted, at most a day, only the known fields', () => {
  const out = shapeHours([hour(3), hour(-1), hour(0), hour(1), ...Array.from({ length: 40 }, (_, i) => hour(4 + i))], NOW);
  assert.equal(out.length, 24);
  assert.deepEqual(out.slice(0, 3).map((x) => x.temp), [15, 16, 18], 'the hour that is over is gone');
  assert.deepEqual(Object.keys(out[0]).sort(), ['at', 'chance', 'condition', 'rain', 'temp']);
});

test('odd values: nothing that is not a number, a word Home Assistant does not have, or no time at all', () => {
  const [a, b] = shapeHours([hour(0, { temperature: 'warm', condition: '<b>hot</b>', precipitation: -4, precipitation_probability: 900 }), hour(1, { temperature: 9999 }), { datetime: 'soon', temperature: 3 }, null, 'x'], NOW);
  assert.deepEqual([a.temp, a.condition, a.rain, a.chance, b.temp], [null, null, null, null, null]);
  for (const raw of [undefined, null, 'x', 7, {}]) assert.deepEqual([shapeHours(raw, NOW), shapeDays(raw), shapeHalfDays(raw)], [[], [], []]);
});

test('days: highest and lowest, at most a week; days and nights apart become days', () => {
  const out = shapeDays(Array.from({ length: 10 }, (_, i) => day(i)));
  assert.equal(out.length, 7);
  assert.deepEqual([out[0].high, out[0].low, out[0].rain], [20, 11, 3.2]);
  const half = shapeHalfDays([day(0, { is_daytime: true, temperature: 21, templow: undefined }), day(0.5, { is_daytime: false, temperature: 9 }), day(1, { is_daytime: true, temperature: 23 })]);
  assert.deepEqual(half.map((x) => [x.high, x.low]), [[21, 9], [23, null]]);
});

test('which source: Home Assistant\'s own first, else the first that works', () => {
  const st = (s) => ({ s, a: {} });
  assert.equal(weatherOf([['weather.b', st('sunny')], ['weather.a', st('rainy')]]), 'weather.a');
  assert.equal(weatherOf([['weather.a', st('sunny')], ['weather.forecast_home', st('rainy')]]), 'weather.forecast_home');
  assert.equal(weatherOf([['weather.a', st('unavailable')], ['weather.b', st('rainy')]]), 'weather.b');
  assert.equal(weatherOf([['weather.a', st('unknown')]]), null);
});

test('one subscription per kind; made again when the entity was gone, changed or was silent for long', () => {
  let clock = 0;
  let n = 0;
  const log = [];
  let all = [['weather.a', { s: 'sunny', a: { supported_features: 3, temperature_unit: '°C', attribution: 'By the\nweather people' } }]];
  const f = createForecast({
    now: () => NOW + clock, weathers: () => all,
    subscribe: (kind, id) => { n += 1; log.push(`+${kind} ${id}`); return n; }, unsubscribe: (id) => log.push(`-${id}`),
  });
  f.follow();
  f.follow();
  assert.deepEqual(log, ['+hourly weather.a', '+daily weather.a'], 'asked once');
  assert.deepEqual([f.take(9, {}), f.take(1, { forecast: [hour(0)] }), f.take(2, { forecast: [day(0)] })], [false, true, true]);
  assert.deepEqual([f.get().hours.length, f.get().days.length, f.get().by], [1, 1, 'By the weather people']);
  f.take(1, { forecast: null });
  assert.equal(f.get().hours.length, 1, 'an answer without a forecast changes nothing');

  all = [['weather.a', { s: 'unavailable', a: {} }]];
  f.follow();
  assert.equal(log.length, 2);
  all = [['weather.a', { s: 'sunny', a: { supported_features: 3 } }]];
  f.follow();
  assert.deepEqual(log.slice(2), ['-1', '-2', '+hourly weather.a', '+daily weather.a'], 'its entity was made anew');
  assert.equal(f.get().hours.length, 1, 'what was known stays until the new one comes');

  clock = 3 * 3_600_000;
  f.follow();
  assert.equal(log.length, 10, 'nothing heard for hours: asked again');
  all = [['weather.b', { s: 'sunny', a: { supported_features: 4 } }]];
  f.follow();
  assert.equal(log.at(-1), '+twice_daily weather.b');
  assert.deepEqual([f.get().hours, f.get().days], [[], []], 'never the forecast of another place');
  f.lost();
  f.follow();
  assert.equal(log.at(-1), '+twice_daily weather.b', 'a new connection subscribes anew');
  assert.equal(log.at(-2), '+twice_daily weather.b', 'and does not end what ended with the old one');
});

test('a source without a forecast: nothing asked, empty lists', () => {
  const f = createForecast({ now: () => NOW, weathers: () => [['weather.a', { s: 'sunny', a: {} }]], subscribe: () => assert.fail('asked'), unsubscribe() {} });
  f.follow();
  assert.deepEqual([f.get().hours, f.get().days], [[], []]);
});

test('from Home Assistant to the answer, without the name of the entity', async () => {
  const soon = Date.now();
  const at = (h) => new Date(soon + h * 3_600_000).toISOString();
  const states = { ...STATES, 'weather.example_town': { s: 'rainy', a: { supported_features: 3, temperature: 7, temperature_unit: '°C', precipitation_unit: 'mm', friendly_name: 'Example town', attribution: 'By the weather people' }, c: 'c', lc: 1 } };
  const fake = await startFakeHa({ states, data: { ...DATA, forecast: { hourly: [hour(0, { datetime: at(0) }), hour(1, { datetime: at(1) })], daily: [day(0, { datetime: at(0) })] } } });
  const ha = createHa({ url: fake.url, token: () => TOKEN, log: quiet });
  try {
    assert.equal(ha.forecast(), null, 'nothing before the states are in');
    ha.start();
    for (let i = 0; i < 200 && !(ha.forecast() && ha.forecast().days.length); i += 1) await new Promise((r) => setTimeout(r, 10));
    const out = ha.forecast();
    assert.deepEqual([out.hours.length, out.days.length, out.unit, out.rainUnit, out.by], [2, 1, '°C', 'mm', 'By the weather people']);
    assert.ok(!/example/i.test(JSON.stringify(out)), 'the entity is often called after the town');
    assert.deepEqual(fake.sent.map((m) => [m.type, m.entity_id, m.forecast_type]), [['weather/subscribe_forecast', 'weather.example_town', 'hourly'], ['weather/subscribe_forecast', 'weather.example_town', 'daily']]);
  } finally {
    ha.stop();
    await fake.close();
  }
});
