import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT, pickLang, waitingText, formatCode, forgetHousehold, startsDark } from '../../app/frontend/js/pair.js';

test('the sign-in pages use the language stored by the dashboard, else the browser', () => {
  assert.equal(pickLang({ lang: 'en' }, 'nl-NL'), 'en');
  assert.equal(pickLang({ lang: 'nl' }, 'en-US'), 'nl');
  assert.equal(pickLang({}, 'nl-BE'), 'nl');
  assert.equal(pickLang({ lang: 'fr' }, 'en-GB'), 'en');
  assert.equal(pickLang(null, undefined), 'en');
});

test('one minute left reads as singular, more as plural', () => {
  assert.match(waitingText('nl', 1), /1 minuut geldig/);
  assert.match(waitingText('en', 1), /1 more minute\./);
  assert.match(waitingText('nl', 3), /3 minuten geldig/);
  assert.match(waitingText('en', 3), /3 more minutes\./);
});

test('both languages have the same texts', () => {
  assert.deepEqual(Object.keys(TEXT.nl).sort(), Object.keys(TEXT.en).sort());
});

test('the code is split in two halves', () => {
  assert.equal(formatCode('ABCDEFGH'), 'ABCD EFGH');
});

test('signed out, a browser forgets its copy of the household, not a configuration that only lives there', () => {
  const store = (entries) => {
    const map = new Map(Object.entries(entries));
    return { getItem: (k) => map.get(k) ?? null, removeItem: (k) => map.delete(k), left: () => [...map.keys()] };
  };
  const copy = store({ 'hhd.config': '{"rooms":{}}', 'hhd.synced': 'true', 'hhd.prefs': '{"lang":"nl"}', 'hhd.setup': '{"done":true}' });
  forgetHousehold(copy);
  assert.deepEqual(copy.left(), ['hhd.synced', 'hhd.prefs', 'hhd.setup'], 'language, theme and the finished setup stay');
  const own = store({ 'hhd.config': '{"rooms":{}}', 'hhd.prefs': '{}' });
  forgetHousehold(own);
  assert.deepEqual(own.left(), ['hhd.config', 'hhd.prefs'], 'made without sign-in: the first person to sign in brings it along');
});

test('the sign-in page is as dark as the dashboard was on this device', () => {
  assert.equal(startsDark({ mode: 'auto', drawn: 'dark' }, false), true);
  assert.equal(startsDark({ mode: 'manual', manual: 'light', drawn: 'light' }, true), false);
  assert.equal(startsDark({}, true), true, 'never shown here: the device decides');
  assert.equal(startsDark({ lang: 'nl' }, false), false);
});
