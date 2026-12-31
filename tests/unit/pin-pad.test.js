// The page side of the PIN pads: closing one leaves the settings where they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');

test('the settings are where they were after setting a PIN', () => {
  // The pad takes the place of the settings, so then there is nothing to measure: the last known place counts.
  assert.match(main, /if \(scroller\) sheetScroll = scroller\.scrollTop;/);
  assert.match(main, /sheet === lastSheet\) nextScroller\.scrollTop = sheetTop \? 0 : sheetScroll;/);
  assert.match(main, /'pin6-cancel': closePin6,/);
});

test('only a PIN typed twice the same is sent, and a lock drops a half-typed one', () => {
  const submit = main.slice(main.indexOf('function submitPin6()'), main.indexOf("api('POST', '/api/lock', { action: p.mode"));
  assert.match(submit, /const chosen = newPin\(p\);[^]*if \(!chosen\) return;[^]*pin: chosen \}/);
  const lock = main.slice(main.indexOf('function lockNow()'), main.indexOf('/** Restart the countdown to the automatic lock.'));
  assert.match(lock, /closeAll\(\);/);
  const closing = main.slice(main.indexOf('function closeAll()'), main.indexOf('function goBack()'));
  assert.match(closing, /if \(s\.pin6 && s\.pin6\.mode === 'set'\) s\.pin6 = null;/);
});
