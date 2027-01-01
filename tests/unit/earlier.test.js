import test from 'node:test';
import assert from 'node:assert/strict';
import { render, setup } from './helpers.js';
import { normalizeConfig, defaultConfig } from '../../app/frontend/js/config.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';

const person = { kind: 'person', name: 'A' };
const open = (state = {}) => render({ state: { view: 'home', settings: true, settingsTab: 'care', me: person, ...state } });
const versions = [{ revision: 7, until: Date.UTC(2026, 10, 3, 12), parts: ['cards', 'cardsSeen', 'rooms'] }, { revision: 4, until: Date.UTC(2026, 10, 2, 12), parts: ['not-known-yet'] }];

test('the earlier settings stand under Maintenance, with what was changed in words', () => {
  const html = open({ earlier: versions });
  const part = html.slice(html.indexOf('id="set-earlier"')).split('</section>')[0];
  assert.equal(part.split('data-action="config-back"').length - 1, 2);
  assert.ok(part.includes('Changed then: cards, floors and rooms<'), 'each once');
  assert.ok(part.includes('Changed then: something else<'), 'a part this page does not know');
  assert.match(part, /data-action="config-back" data-arg="7"/);
  assert.ok(!part.includes('Tap again'));
  assert.ok(open({ earlier: versions, confirm: 'earlier:4' }).includes('Tap again to put back'));
});

test('without an answer there is no such section, and an empty list says so', () => {
  assert.ok(!open().includes('id="set-earlier"'));
  assert.ok(open({ earlier: [] }).includes('Nothing has been changed yet'));
});

test('a paired device does not get them', () => {
  assert.ok(!open({ me: { kind: 'device', name: 'T' }, earlier: versions }).includes('id="set-earlier"'));
});

test('every part of the settings has a name', () => {
  const { c } = setup();
  const config = normalizeConfig(defaultConfig(c.d), c.d);
  const shown = (id) => open({ earlier: [{ revision: 1, until: 0, parts: [id] }] });
  const unnamed = Object.keys(config).filter((id) => id !== 'version' && shown(id).includes('Changed then: something else<'));
  assert.deepEqual(unnamed, []);
  ['en', 'nl'].forEach((lang) => assert.ok(createI18n(lang).tx('toast.configBack').length > 5));
});
