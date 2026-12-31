// The night screen: when it comes and goes, and what it says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { danger, dayAhead, drift, firstAppointment, insideTemp, isNight, nightChoice, rests } from '../../app/frontend/js/night.js';

const at = (h, m = 0, day = 1) => new Date(2026, 5, day, h, m).getTime();
const MIN = 60_000;
const device = { me: { kind: 'device' } };

test('a paired device has it at night, somebody\'s own phone only when asked', () => {
  assert.deepEqual([nightChoice(device), nightChoice({ me: { kind: 'person' } }), nightChoice({}), nightChoice({ ...device, night: 'off' }), nightChoice({ night: 'always' }), nightChoice({ ...device, night: 'x' })], ['night', 'off', 'off', 'off', 'always', 'night']);
});

test('which kind of device this is counts from the start, before the server says so', () => {
  assert.deepEqual([nightChoice({ paired: true }), nightChoice({ paired: true, me: { kind: 'person' } }), nightChoice({ paired: false, ...device })], ['night', 'off', 'night']);
});

test('smoke, gas and water keep the screen on; a valve that says "unsafe" for weeks does not', () => {
  const item = (cls, more = {}) => [{ kind: 'alarm', cls, quiet: false, ...more }];
  assert.deepEqual(['smoke', 'carbon_monoxide', 'gas', 'moisture', 'safety'].map((cls) => danger(item(cls))), [true, true, true, true, false]);
  assert.equal(danger(item('smoke', { quiet: true })), false);
  assert.equal(danger([{ kind: 'battery', cls: 'battery' }]), false);
});

test('ten minutes after the last touch, between ten and seven', () => {
  const now = at(23);
  assert.equal(rests(device, { usedAt: now - 9 * MIN, now }), false);
  assert.equal(rests(device, { usedAt: now - 10 * MIN, now }), true);
  assert.equal(rests(device, { usedAt: 0, now: at(12) }), false, 'by day the dashboard shows');
  assert.equal(rests({ ...device, night: 'always' }, { usedAt: 0, now: at(12) }), true);
  assert.equal(rests({ ...device, night: 'off' }, { usedAt: 0, now }), false);
  assert.deepEqual([21, 22, 3, 6, 7].map((h) => isNight(new Date(at(h, 59)))), [false, true, true, true, false]);
});

test('never over an alarm, nor in the first-run setup', () => {
  const now = at(2);
  assert.equal(rests(device, { usedAt: 0, alarm: true, now }), false);
  assert.equal(rests({ ...device, onboard: { step: 0 } }, { usedAt: 0, now }), false);
});

test('inside: the middle one, so a freezer does not count for the house', () => {
  const rooms = { a: { temp: 20 }, b: { temp: 21 }, freezer: { temp: -18 }, garden: { temp: 3, outdoor: true }, hall: {} };
  assert.equal(insideTemp(rooms), 20);
  assert.equal(insideTemp({ a: { temp: 20 }, b: { temp: 21 } }), 20.5);
  assert.equal(insideTemp({ garden: { temp: 3, outdoor: true } }), null);
  assert.equal(insideTemp(undefined), null);
});

test('the first appointment: of tomorrow in the evening, of today in the small hours', () => {
  const ev = (start, more = {}) => ({ cal: 'calendar.a', start: new Date(start).toISOString(), title: 'x', allDay: false, private: false, ...more });
  const events = [ev(at(15, 0, 2), { title: 'later' }), ev(at(9, 0, 2), { title: 'first' }), ev(at(8, 0, 2), { cal: 'calendar.other' }), ev(at(20, 0, 1), { title: 'tonight' }), { cal: 'calendar.a', start: '2026-06-02', allDay: true, title: 'all day' }];
  assert.equal(firstAppointment(events, ['calendar.a'], at(23)).title, 'first');
  assert.equal(firstAppointment(events, ['calendar.a'], at(3, 0, 2)).title, 'first');
  assert.equal(firstAppointment(events, ['calendar.a'], at(10, 0, 2)).title, 'later', 'what is over is gone');
  assert.equal(firstAppointment([ev(at(9, 0, 2), { private: true, title: 'secret' })], ['calendar.a'], at(23)).title, null);
  assert.equal(firstAppointment(undefined, [], at(23)), null);
  assert.equal(dayAhead(at(17)).getDate(), 1);
  assert.equal(dayAhead(at(18)).getDate(), 2);
});

test('the clock moves a little each minute and stays near the middle', () => {
  const seen = new Set();
  for (let i = 0; i < 49; i += 1) { const p = drift(i * MIN); seen.add(p.join()); assert.ok(p.every((x) => Math.abs(x) <= 24)); }
  assert.equal(seen.size, 49);
});
