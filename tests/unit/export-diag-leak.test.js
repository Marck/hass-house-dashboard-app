// Security review (PROJECT_PLAN 7.4): the exported configuration and the
// diagnostics section hold no credential, identity header or Home Assistant
// address, even when the stored configuration was given such fields (the
// backend stores what a signed-in person sends without interpreting it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { defaultConfig, normalizeConfig, parseConfig, serializeConfig } from '../../app/frontend/js/config.js';
import { DIAG, render } from './helpers.js';

const TOKEN = 'eyJ-token-not-real';
const HA_URL = 'http://ha-not-real.invalid:8123';
const HEADER = 'X-Authentik-Username';
// Keys that are not ids: maps keyed by a room, entity or player id keep any
// id-shaped key, and their values are labels the person typed (the export hint
// says the file holds them). What must go is every field outside the schema.
const SECRETS = { accessToken: TOKEN, hassUrl: HA_URL, [HEADER]: 'person-not-real', Authorization: `Bearer ${TOKEN}` };
const NEEDLES = [TOKEN, 'ha-not-real', HEADER, 'person-not-real', 'accessToken', 'hassUrl', 'Authorization'];

/** A copy of `value` with the secret fields added to every object in it, arrays included. */
function salted(value) {
  if (Array.isArray(value)) return [...value.map(salted), { ...SECRETS }];
  if (value && typeof value === 'object') {
    return { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, salted(v)])), ...SECRETS };
  }
  return value;
}

const leaks = (text) => NEEDLES.filter((needle) => text.includes(needle));

test('the export drops credential, header and address fields at every level', () => {
  const d = createFixture();
  const cfg = defaultConfig(d);
  cfg.entities = { 'light.one': { readOnly: true } };
  cfg.calendar = { ids: ['calendar.one'], colors: {} };
  const dirty = salted(cfg);
  assert.ok(leaks(JSON.stringify(dirty)).length === NEEDLES.length, 'the salted input carries every needle');

  // Loaded from storage or from the backend, then exported.
  const loaded = serializeConfig(normalizeConfig(dirty, d));
  assert.deepEqual(leaks(loaded), []);
  assert.equal(loaded, serializeConfig(normalizeConfig(cfg, d)), 'the salt changes nothing that is kept');

  // Imported from a file, then exported again.
  const imported = parseConfig(JSON.stringify(dirty), d);
  assert.ok(imported, 'a salted but otherwise valid file still imports');
  assert.deepEqual(leaks(serializeConfig(imported)), []);
});

test('the diagnostics section shows only what the browser reports about itself', () => {
  const html = render({ state: { settings: true, diag: { ...DIAG, ...SECRETS } } });
  assert.ok(html.includes('diag-list'), 'the diagnostics section is rendered');
  assert.deepEqual(leaks(html), []);
});

// What the export does hold, field by field. A new field fails here first: decide whether it may be in a file
// people move around, and whether the hint above the button (settings.backup.hint) still tells the truth.
test('the export holds exactly these fields; the hint says it is private and not encrypted', async () => {
  const d = createFixture();
  const cfg = JSON.parse(serializeConfig(normalizeConfig(defaultConfig(d), d)));
  assert.deepEqual(Object.keys(cfg).sort(), ['calendar', 'cards', 'cardsSeen', 'costs', 'energy', 'entities', 'ev', 'floors', 'house', 'music', 'net', 'people', 'places', 'rooms', 'version']);
  assert.deepEqual(Object.keys(Object.values(cfg.rooms)[0]).sort(), ['areas', 'exclude', 'include', 'label', 'lamps']);
  assert.deepEqual(Object.keys(cfg.floors[0]).sort(), ['id', 'label', 'rooms']);
  assert.deepEqual(Object.keys(cfg.music).sort(), ['favs', 'members', 'multi', 'names', 'overview', 'players', 'preferred', 'show']);
  assert.deepEqual([Object.keys(cfg.people), Object.keys(cfg.calendar).sort()], [['hidden'], ['colors', 'ids']]);
  assert.deepEqual([Object.keys(cfg.costs).sort(), Object.keys(cfg.costs.fixed).sort()], [['fee', 'fixed', 'map', 'span'], ['credit', 'grid', 'supply', 'water']]);
  const [en, nl] = await Promise.all(['en', 'nl'].map((lang) => import(`../../app/frontend/js/i18n/${lang}.js`)));
  assert.match(en.default['settings.backup.hint'], /not encrypted.*people you hid.*private/s);
  assert.match(nl.default['settings.backup.hint'], /niet versleuteld.*verborgen.*privé/s);
});
