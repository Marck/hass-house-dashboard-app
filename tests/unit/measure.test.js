import test from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET, DAYS, createMeasure } from '../../app/frontend/js/measure.js';
import { render } from './helpers.js';

const T0 = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A device with a clock that is set by hand and a storage that outlives the page. */
function device(kept = null, at = T0) {
  const clock = { at };
  const disk = { kept };
  const open = (build = 'v1') => createMeasure({ now: () => clock.at, build, store: { read: () => disk.kept, write: (x) => { disk.kept = JSON.parse(JSON.stringify(x)); } } });
  return { clock, disk, open };
}

test('nothing measured yet is said as such, not as good or bad', () => {
  const r = device().open().report('tablet');
  assert.deepEqual([r.open, r.taps, r.shown, r.back].map((x) => x.ok), [null, null, null, null]);
  assert.deepEqual([r.open.ms, r.taps.usual, r.shown.usual, r.back.longest], [null, null, null, null]);
});

test('opening: within the budget, only right after the browser started, or too slow', () => {
  const at = (kind, ms) => { const m = device().open(); m.opened(ms); m.opened(1); return m.report(kind).open; };
  const { open, first } = BUDGET.tablet;
  assert.deepEqual(at('tablet', open), { ms: open, ok: true }, 'only the first drawing counts');
  assert.equal(at('tablet', open + 1).ok, null);
  assert.equal(at('tablet', first).ok, null);
  assert.equal(at('tablet', first + 1).ok, false);
  assert.equal(at('phone', BUDGET.phone.first + 1).ok, false);
  assert.ok(BUDGET.phone.first < BUDGET.tablet.first && BUDGET.phone.tap < BUDGET.tablet.tap, 'a phone has to be faster');
});

test('taps: what is usual, and how many were over the budget', () => {
  const m = device().open();
  m.tapped(900);
  for (let i = 0; i < 18; i += 1) m.tapped(50);
  assert.equal(m.report('tablet').taps.ok, null, 'too few to say');
  m.tapped(50);
  assert.deepEqual(m.report('tablet').taps, { count: 20, usual: 50, slow: 1, ok: true });
  m.tapped(900);
  assert.equal(m.report('tablet').taps.ok, false, 'more than one in twenty');
  [NaN, -5, undefined, Infinity].forEach((ms) => m.tapped(ms));
  assert.equal(m.report('tablet').taps.count, 21, 'a clock that makes no sense is left out');
  for (let i = 0; i < 1000; i += 1) m.tapped(50);
  assert.equal(m.report('tablet').taps.slow, 0, 'the newest count, and the list stays short');
});

test('a switched device: from the tap until its new state is drawn, and only for what was asked', () => {
  const { clock, open } = device();
  const m = open();
  m.sent('light.a');
  clock.at += 400;
  m.changed(['light.b', 'light.a']);
  assert.equal(m.report('tablet').shown.count, 0, 'not on the screen yet');
  clock.at += 300;
  m.drawn();
  assert.deepEqual(m.report('tablet').shown, { count: 1, usual: 700, longest: 700, ok: true });
  m.changed(['light.a']);
  m.drawn();
  assert.equal(m.report('tablet').shown.count, 1, 'a later change is not an answer');
  m.sent('light.a');
  m.refused('light.a');
  m.changed(['light.a']);
  m.drawn();
  assert.equal(m.report('tablet').shown.count, 1, 'nor is one after a refusal');
  m.sent('light.a');
  clock.at += 60_000;
  m.changed(['light.a']);
  m.drawn();
  assert.equal(m.report('tablet').shown.count, 1, 'nor one a minute later');
  m.sent('light.a');
  clock.at += 5000;
  m.changed(['light.a']);
  m.drawn();
  m.sent('light.a');
  clock.at += 5000;
  m.changed(['light.a']);
  m.drawn();
  assert.deepEqual(m.report('tablet').shown, { count: 3, usual: 5000, longest: 5000, ok: false });
});

test('a break counts from when the dashboard could return: asleep or without a network it cannot', () => {
  const { clock, open } = device();
  const m = open();
  m.back();
  m.canReturn();
  assert.equal(m.report('tablet').back.count, 0, 'no break, nothing to come back from');
  m.lost();
  clock.at += 1000;
  m.lost();
  clock.at += 1000;
  m.back();
  assert.deepEqual(m.report('tablet').back, { count: 1, longest: 2000, ok: true }, 'every retry reports the loss again');
  m.lost();
  clock.at += 8 * HOUR;
  m.canReturn();
  clock.at += 4000;
  m.back();
  assert.deepEqual(m.report('tablet').back, { count: 2, longest: 4000, ok: true });
  m.lost();
  clock.at += 40_000;
  m.back();
  assert.deepEqual(m.report('tablet').back, { count: 3, longest: 40_000, ok: null }, 'it can be the server: no verdict on the device');
});

test('reloads: when it was opened, how often, and which were for a new version', () => {
  const dev = device();
  dev.open('v1');
  dev.clock.at += 20 * HOUR;
  dev.open('v1');
  dev.clock.at += HOUR;
  const m = dev.open('v2');
  dev.clock.at += 5 * HOUR;
  const r = m.report('tablet');
  assert.deepEqual(r.since, { at: T0 + 21 * HOUR, ms: 5 * HOUR, renewed: true });
  assert.deepEqual(r.starts, { count: 3, renewed: 1 });
  dev.clock.at = T0 + DAYS * DAY;
  assert.deepEqual(m.report('tablet').starts, { count: 2, renewed: 1 }, 'older than a week is gone, and the new version stays one');
  assert.equal(dev.open('v2').report('tablet').since.renewed, false);
  dev.clock.at += 30 * DAY;
  const late = dev.open('v3').report('tablet');
  assert.deepEqual([late.since.renewed, late.starts], [true, { count: 1, renewed: 1 }], 'also after weeks on the wall');
});

test('a storage with something else in it, or none, breaks nothing', () => {
  for (const kept of [null, 'x', 7, {}, [null, 1, { at: 'x' }, { at: T0 + DAY, build: 'v1' }, { at: T0 - 1, build: 5 }]]) {
    const dev = device(kept);
    assert.deepEqual(dev.open().report('tablet').starts, { count: 1, renewed: 0 }, JSON.stringify(kept));
  }
  const many = Array.from({ length: 5000 }, (_, i) => ({ at: T0 - i - 1, build: 'v1', extra: 'x' })).reverse();
  const dev = device(many);
  dev.open();
  assert.ok(dev.disk.kept.length <= 200, 'the list stays short');
  assert.deepEqual(Object.keys(dev.disk.kept[0]).sort(), ['at', 'build', 'renewed'], 'a time and a build, nothing else');
});

test('the settings show it: values, goals and a verdict in words, and nothing of the live house in the demo', () => {
  const { clock, open } = device(null, new Date(2026, 0, 5, 9, 7).getTime());
  const m = open();
  m.opened(1840);
  for (let i = 0; i < 20; i += 1) m.tapped(64);
  m.sent('light.a'); clock.at += 640; m.changed(['light.a']); m.drawn();
  clock.at += 20 * HOUR;
  const html = (extra = {}, kind = 'tablet', lang = 'nl') => render({ lang, state: { settings: true, settingsTab: 'care', measured: { ...m.report(kind), live: true, ...extra } } });
  const page = html();
  assert.match(page, /Open zonder herladen<\/b><small>Sinds 05-01-2026 09:07<\/small><\/span><strong>20 u</);
  assert.match(page, /is-ok[\s\S]{0,200}binnen het doel[\s\S]{0,80}Openen<\/b><small>Doel 3.s, of 6.s als de browser net gestart is<\/small><\/span><strong>1,8.s</);
  assert.match(page, /Antwoord op een tik<\/b><small>Meestal; 0 van 20 trager dan 200.ms<\/small><\/span><strong>60.ms</);
  assert.match(page, /Schakelen<\/b><small>Meestal, van tik tot de nieuwe stand in beeld is. Over 1×, langste 640.ms, doel 2.s</);
  assert.match(page, /Geen onderbreking sinds het openen<\/small><\/span><strong>nog niet</);
  assert.ok(!page.includes('light.a'), 'not what was switched');
  assert.doesNotMatch(html({ live: false }), /Schakelen<|Weer live/);
  assert.match(html({ open: { ms: 9000, ok: false } }, 'phone', 'en'), /is-fail[\s\S]{0,200}slower than the goal[\s\S]{0,60}Opening<\/b><small>Goal 2.s, or 4.s right after the browser starts<\/small><\/span><strong>9\.0.s</);
  assert.doesNotMatch(render({ state: { settings: true, settingsTab: 'care', measured: null } }), /class="measured"/);
});
