import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dictionaries, LANGS, missing, createI18n } from '../../app/frontend/js/i18n/index.js';
import { NET_SOURCES } from '../../app/frontend/js/config.js';
import { defaultLock, hashPin } from '../../app/frontend/js/lock.js';
import { DEVICE_IDLE_DAYS } from '../../app/backend/devices.js';
import { LAYOUTS, DIAG, MEASURED, setup, render, evConfigured } from './helpers.js';

const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort().join(',');

test('English and Dutch have the same keys and placeholders', () => {
  const en = Object.keys(dictionaries.en).sort();
  const nl = Object.keys(dictionaries.nl).sort();
  assert.deepEqual(nl, en);
  en.forEach((key) => assert.equal(placeholders(dictionaries.nl[key]), placeholders(dictionaries.en[key]), key));
});

test('values are non-empty plain text and plurals come in pairs', () => {
  LANGS.forEach((lang) => {
    Object.entries(dictionaries[lang]).forEach(([key, value]) => {
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${lang}:${key} is empty`);
      assert.ok(!/[<>]/.test(value), `${lang}:${key} contains markup`);
      if (key.endsWith('.one')) assert.ok(`${key.slice(0, -4)}.other` in dictionaries[lang], `${lang}:${key} has no .other`);
    });
  });
});

test('no German text is left from the reference design', () => {
  const words = /\b(und|nicht|oder|mit|für|auf|aus|ein|eine|heute|wohnzimmer|küche|schlafzimmer|heizung|klimaanlage|garten|geräte|übersicht|verbrauch|speicher|netzwerk|einstellungen)\b/i;
  LANGS.forEach((lang) => {
    Object.entries(dictionaries[lang]).forEach(([key, value]) => {
      assert.ok(!words.test(value) && !/[ßäü]/i.test(value), `${lang}:${key} looks German: ${value}`);
    });
  });
});

test('a missing key is reported instead of failing silently', () => {
  const before = missing.size;
  assert.equal(createI18n('en').t('no.such.key'), '[no.such.key]');
  assert.equal(missing.size, before + 1);
  missing.delete('en:no.such.key');
});

test('money uses the currency of the entity and survives a bad code', () => {
  const f = createI18n('en');
  const seen = new Date(2026, 11, 31, 9, 5);
  assert.match(createI18n('nl').stamp(seen), /^31-12-2026,? 09:05$/); // the dashboard's language, not the browser's
  assert.match(f.stamp(seen), /^31\/12\/2026, 09:05$/);
  assert.equal(f.stamp(new Date(undefined)), '-', 'an unknown moment does not stop the page');
  assert.match(f.money(4.28, 'EUR'), /4\.28/);
  assert.match(f.money(4.28, 'USD'), /\$/);
  assert.equal(f.money(4.28, 'not a currency'), '4.28 not a currency');
  assert.equal(f.money(4.28, undefined), '4.28');
});

/** Every screen, sheet, menu and edit mode the app can show. */
function states(d) {
  const rooms = Object.keys(d.rooms);
  return [
    { view: 'home' }, { view: 'energy' }, { view: 'network' },
    { view: 'home', floor: 'floor_02' }, { view: 'home', floor: 'floor_03' },
    { view: 'home', menu: 'lang' }, { view: 'home', menu: 'theme' },
    { view: 'home', menu: 'theme', theme: { mode: 'manual', manual: 'dark' } },
    { view: 'home', menu: 'theme', sun: 'unavailable' },
    { view: 'home', menu: 'theme', sunLive: true, sun: 'below' }, { view: 'home', menu: 'theme', sunLive: true, sun: 'unavailable' },
    { view: 'home', edit: true, planEdit: true }, { view: 'energy', edit: true }, { view: 'network', edit: true },
    { view: 'network', netTab: 'availability' }, { view: 'network', menu: 'net-filter' }, { view: 'home', edit: true, confirm: 'layout' },
    { view: 'home', grouping: true }, { view: 'network', site: 'site_02' },
    ...['all', ...NET_SOURCES].map((netView) => ({ view: 'network', netView })),
    { view: 'network', netView: 'unifi', device: 'dev_07' }, { view: 'network', netView: 'zigbee', device: 'dev_45' }, { view: 'network', device: 'dev_48' },
    ...['day', 'week', 'month'].map((evPeriod) => ({ view: 'energy', evPeriod })),
    { view: 'energy', settings: true }, { view: 'home', settings: true, confirm: 'config' },
    { view: 'home', settings: true, diag: DIAG, lock: { ...defaultLock(), enabled: true, method: 'pin' } },
    { view: 'home', settings: true, measured: MEASURED }, { view: 'home', settings: true, measured: { ...MEASURED, since: { ...MEASURED.since, renewed: false }, shown: { count: 3, usual: 500, longest: 900, ok: true }, back: { count: 0, longest: null, ok: null } } },
    { view: 'home', settings: true, diag: DIAG, lock: { ...defaultLock(), enabled: true, method: 'pin', pin: hashPin('1234'), scope: 'nolights', idle: 10 } },
    { view: 'home', locked: true, lock: { ...defaultLock(), enabled: true } },
    { view: 'network', locked: true, pinPad: true, pinEntry: '12', lock: { ...defaultLock(), enabled: true, method: 'pin', pin: hashPin('1234') } },
    { view: 'home', room: 'room_01', locked: true, lock: { ...defaultLock(), enabled: true, scope: 'settings' } },
    ...rooms.map((room) => ({ view: 'home', room })),
    ...rooms.map((room) => ({ view: 'home', room, roomCfg: true, confirm: `room:${room}` })),
  ];
}

test('every screen renders in both languages and all layouts without gaps', () => {
  const tweak = (cfg) => {
    evConfigured(cfg);
    cfg.ev.map.power = 'sensor_04'; // unavailable
    cfg.rooms.room_01.include.push('switch_06');
    cfg.rooms.room_01.exclude.push('light_02');
  };
  let count = 0;
  LANGS.forEach((lang) => {
    LAYOUTS.forEach((layout) => {
      states(setup().d).forEach((state) => {
        const html = render({ lang, tweak, state: { ...state, layout } });
        const where = `${lang} ${layout} ${JSON.stringify(state)}`;
        assert.ok(html.length > 500, where);
        assert.ok(!/\[[a-z]+\.[\w.]+\]/.test(html), `untranslated key in ${where}`);
        assert.ok(!/undefined|NaN|\[object/.test(html), `broken value in ${where}`);
        assert.ok(!/\sstyle="/.test(html) && !/<script/i.test(html), `inline style or script in ${where}`);
        count += 1;
      });
    });
  });
  assert.deepEqual([...missing], []);
  assert.ok(count > 300);
});

test('no text assumes that a paired device is a tablet or hangs on a wall', () => {
  const words = /tablet|on the wall\b|wall-?mounted|aan de (muur|wand)\b/i; // a wall light keeps its name
  LANGS.forEach((lang) => Object.entries(dictionaries[lang]).forEach(([key, value]) => assert.ok(!words.test(value), `${lang}:${key}`)));
  ['welcome.html', 'pair.html', 'js/pair.js'].forEach((file) => assert.ok(!words.test(readFileSync(new URL(`../../app/frontend/${file}`, import.meta.url), 'utf8')), file));
});

test('approving a device names how long it really stays signed in', () => {
  assert.ok(dictionaries.en['devices.confirm'].includes(`${DEVICE_IDLE_DAYS} days`));
  assert.ok(dictionaries.nl['devices.confirm'].includes(`${DEVICE_IDLE_DAYS} dagen`));
});
