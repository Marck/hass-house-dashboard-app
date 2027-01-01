// The sound of a timer and of the doorbell: what is played, and when a browser does not let it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RING_GAP_MS, RING_MS, RING_TIMES } from '../../app/frontend/js/doorbell.js';
import { ringsAloud } from '../../app/frontend/js/start.js';
import { render } from './helpers.js';

const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
let played = [];
let allowed = false; // somebody touched the page
let context = null;
class FakeAudio {
  constructor() { Object.assign(this, { state: 'suspended', currentTime: 0, destination: {} }); context = this; }
  resume() {
    if (!allowed) return Promise.reject(new Error('not after a touch'));
    return Promise.resolve().then(() => { this.state = 'running'; });
  }
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime: (v) => assert.ok(v > 0 && v <= 0.5) }, connect() {} }; }
  createOscillator() { const note = { frequency: {}, connect() {}, start: (at) => played.push([note.frequency.value, at]), stop() {} }; return note; }
}
const soon = () => new Promise((resolve) => { setTimeout(resolve, 5); });

test('no sound before a touch, then ding and dong, and three notes for a timer', async (t) => {
  globalThis.window = { AudioContext: FakeAudio };
  t.after(() => { delete globalThis.window; });
  const { chime, dingDong, openSound } = await import('../../app/frontend/js/chime.js');
  assert.equal(dingDong(), false, 'nobody touched the page yet');
  openSound();
  assert.equal(dingDong(), false);
  await soon();
  assert.deepEqual(played, [], 'the browser refused, and nothing waits to be played later');
  allowed = true;
  assert.equal(dingDong(), false, 'not at once');
  await soon();
  assert.equal(played.length, 4, 'but as soon as it can');
  const [ding, dong] = [played[0], played[2]];
  assert.ok(ding[0] > dong[0] && ding[1] < dong[1], 'the high one first');
  played = [];
  assert.equal(chime(), true);
  assert.equal(played.length, 3);
  // A browser that lets it go much later: the ring is over by then.
  played = [];
  context.state = 'suspended';
  let letGo;
  context.resume = () => new Promise((resolve) => { letGo = resolve; });
  const { now } = Date;
  t.after(() => { Date.now = now; });
  dingDong();
  Date.now = () => now() + 5000;
  letGo();
  await soon();
  assert.deepEqual(played, []);
});

test('a paired device rings aloud, a phone only when it was told to; and it stops when the door is closed', () => {
  assert.equal(ringsAloud({ me: { kind: 'device' }, ringSound: null }), true);
  assert.equal(ringsAloud({ me: { kind: 'person' }, ringSound: null }), false);
  assert.equal(ringsAloud({ me: { kind: 'person' }, ringSound: true }), true);
  assert.equal(ringsAloud({ me: { kind: 'device' }, ringSound: false }), false);
  assert.match(render({ state: { settings: true, ringSound: true } }), /aria-checked="true" aria-label="Doorbell sound" data-action="ring-sound"/);
  assert.match(render({ state: { settings: true, ringSound: null } }), /aria-checked="false" aria-label="Doorbell sound" data-action="ring-sound"/);
  // Under a heading of its own, on this device's tab: in the start screen's section nobody finds it.
  for (const [lang, title] of [['en', 'Doorbell'], ['nl', 'Deurbel']]) {
    const html = render({ lang, state: { settings: true } });
    const section = html.slice(html.indexOf('<section id="set-bell-sound">')).split('</section>')[0];
    assert.match(section, new RegExp(`>${title}<`), lang);
    assert.equal(html.split('data-action="ring-sound"').length, 2, 'once');
    assert.ok(section.includes('data-action="ring-sound"'));
  }
  assert.ok(RING_TIMES > 1 && RING_TIMES * RING_GAP_MS < RING_MS, 'several times, and quiet before the door leaves the screen');
  const close = main.slice(main.indexOf('function closeRing'), main.indexOf('/** Called with the states'));
  assert.match(close, /window\.clearTimeout\(ringSounds\)/);
});
