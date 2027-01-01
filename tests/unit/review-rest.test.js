// The medium and low findings of the design review (2026-12-22, F11 to F30), and the speaker tabs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edit } from '../../app/frontend/js/config.js';
import { SETTINGS_TABS, SETTINGS_AT } from '../../app/frontend/js/views/editor.js';
import { defaultLock, isBlocked } from '../../app/frontend/js/lock.js';
import { LAYOUTS, render, setup, viewAll } from './helpers.js';

const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
const count = (html, mark) => html.split(mark).length - 1;
const between = (html, from, to) => { const at = html.indexOf(from); return html.slice(at, html.indexOf(to, at)); };

test('climate: the number you set is the big one, the temperature now is beside it', () => {
  const { c, d } = setup({ state: { room: 'room_01' } });
  const id = d.rooms.room_01.climate.find((x) => d.climate[x].kind === 'ac');
  const unit = d.climate[id];
  Object.assign(unit, { on: true, target: 22, current: 17 });
  const read = () => between(viewAll(c).split(`data-bind="climate-visual:${id}"`)[1], 'class="climate-read', 'class="thermo"');
  assert.match(read(), /class="big">22\.0/);
  assert.match(read(), /climate-now">now 17/);
  unit.on = false;
  assert.match(read(), /climate-read is-off/);
  // A range that is kept has no single target: the temperature now is what there is.
  Object.assign(unit, { on: true, range: [19, 23] });
  assert.match(read(), /class="big">17\.0/);
  Object.assign(unit, { range: undefined, current: null });
  assert.doesNotMatch(read(), /NaN|null|climate-now/);
});

test('room lights: every lamp counts, and the wall switch that powers them is with them', () => {
  const { c, d } = setup();
  const room = Object.values(d.rooms).find((r) => r.lights.some((l) => d.lights[l].feed && r.switches.includes(d.lights[l].feed)));
  const sw = d.lights[room.lights.find((l) => d.lights[l].feed)].feed;
  d.switches[sw].on = false;
  c.s.room = Object.keys(d.rooms).find((id) => d.rooms[id] === room);
  const html = viewAll(c);
  const lights = between(html, 'data-action="lights-all"', '</section>');
  assert.ok(lights.includes(`data-action="switch" data-arg="${sw}"`) && lights.includes(`data-action="power-on" data-arg="${sw}"`));
  assert.equal(count(html, `data-action="switch" data-arg="${sw}"`), 1, 'not a second time under Power');
  assert.match(html, new RegExp(`\\d of ${room.lights.length} on, \\d unreachable`));
});

test('editing cards: hide is not the close icon, reset needs a second tap, the order is shown', () => {
  const html = render({ state: { edit: true } });
  assert.match(html, /aria-label="Hide Music"/);
  assert.match(html, /<small>1 of \d<\/small>/);
  assert.match(render({ state: { edit: true, confirm: 'layout' } }), /btn-danger is-armed" data-action="layout-reset"/);
  assert.match(main, /'layout-reset'\(\) \{\n\s+if \(!confirmed\('layout'\)\) return;/);
  assert.match(css, /\.banner\.is-edit \{[^}]*position: sticky/);
});

test('the floor plan editor comes into view when it opens and has its own way out', () => {
  assert.match(render({ state: { planEdit: true } }), /class="editor-head">[^]*?data-action="plan-edit"/);
  assert.match(main, /scrollNext = s\.planEdit \? '\.editor' : '\.plan'/);
});

test('network: the uplink comes first, one filter menu, and offline is never the part cut off', () => {
  LAYOUTS.forEach((layout) => {
    const html = render({ state: { view: 'network', layout } });
    assert.ok(html.indexOf('class="net-uplink"') > 0 && html.indexOf('class="net-uplink"') < html.indexOf('stat-card'), layout);
    assert.ok(!html.includes('data-action="site"') && html.includes('data-action="net-filter"'), layout);
    assert.ok(count(html, '<small><b class="dev-off">') > 0, layout);
  });
  const open = render({ state: { view: 'network', menu: 'net-filter' } });
  ['net-view', 'site', 'settings'].forEach((name) => assert.ok(open.includes(`data-action="${name}"`), name));
  assert.match(render({ state: { view: 'network', device: 'dev_07' } }), /<dt>ID<\/dt><dd><span class="mono">dev-07/);
  const zigbee = render({ state: { view: 'network' }, tweak: (cfg) => edit.toggleNetSource(cfg, 'unifi') });
  assert.ok(!zigbee.includes('net-uplink'), 'no uplink known without UniFi');
  assert.equal(isBlocked({ ...defaultLock(), enabled: true }, true, 'net-filter'), false, 'looking around stays possible');
});

test('settings are in three parts, each setting in exactly one of them', () => {
  const parts = SETTINGS_TABS.map((settingsTab) => render({ state: { settings: true, settingsTab, lock: { ...defaultLock(), enabled: true } } }).split('class="sheet-tabs"')[1]);
  const names = (html) => new Set((html.match(/data-(action|input)="[\w-]+"/g) || []).filter((x) => !/settings-tab|"menu"|lock-now/.test(x)));
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => assert.deepEqual([...names(a)].filter((x) => names(b).has(x)), [])));
  assert.ok(parts[0].includes('lock-toggle') && parts[1].includes('rooms-edit') && parts[2].includes('config-export'));
  Object.keys(SETTINGS_AT).forEach((at) => assert.ok(parts[SETTINGS_TABS.indexOf(SETTINGS_AT[at])].includes(`id="set-${at}"`), at));
  // The pickers of a card that is off are noise.
  assert.ok(!parts[1].includes('data-input="ev-map"'));
  assert.ok(render({ state: { settings: true }, tweak: (cfg) => cfg.cards.energy.push('ev') }).includes('data-input="ev-map"'));
});

test('a new PIN is readable while typed and saved by its button only', () => {
  const html = render({ state: { settings: true, settingsTab: 'device', pinNew: '12', lock: { ...defaultLock(), enabled: true, method: 'pin' } } });
  assert.match(html, /<input type="text"[^>]*value="12"[^>]*data-input="lock-pin"/);
  assert.doesNotMatch(main, /'lock-pin'\(/, 'leaving the field saves nothing');
  assert.match(main, /if \(!s\.settings\) s\.pinNew = '';/);
});

test('the PIN pad: its own icon for removing a digit, and a wrong PIN shows', () => {
  const lock = { ...defaultLock(), enabled: true, method: 'pin' };
  const pad = (extra) => render({ state: { lock, locked: true, pinPad: true, pinEntry: '', ...extra } });
  assert.match(pad({ pinWrong: true }), /class="pin-dots is-wrong"/);
  assert.doesNotMatch(pad({}), /is-wrong/);
  assert.match(css, /prefers-reduced-motion: no-preference\) \{[^@]*\.is-wrong/);
});

test('home greets only when somebody may be home', () => {
  const title = (tweak, state) => { const { c, d, cfg } = setup({ state }); tweak(d, cfg, c.s); return /<h1[^>]*>([^<]*)/.exec(viewAll(c))[1]; };
  const all = (state) => (d) => d.people.forEach((p) => { p.state = state; });
  LAYOUTS.forEach((layout) => {
    assert.equal(title(all('away'), { layout }), 'Nobody home');
    assert.equal(title(all('home'), { layout }), 'Welcome home');
    assert.equal(title(all('unknown'), { layout }), 'Welcome home');
    // A hidden person may be home, and a tablet without its household window may not tell.
    assert.equal(title((d, cfg) => { all('away')(d); cfg.people = { hidden: ['person.x'] }; }, { layout }), 'Welcome home');
    assert.equal(title((d, cfg, s) => { all('away')(d); d.live = true; s.me = { kind: 'device', name: 'Wall' }; s.tablet = { level: 'locked' }; }, { layout }), 'Welcome home');
  });
});

test('several choices at once have tick boxes, one choice is a segmented control', () => {
  const html = render({ state: { settings: true } });
  assert.match(html, /class="btn pick[^>]*data-action="speakers-show"/);
  assert.match(html, /class="btn pick[^>]*data-action="speakers-member"/);
});

test('no bell without notifications, no dashed button that adds nothing', () => {
  assert.ok(!render({ state: { view: 'energy' } }).includes('data-action="bell"'));
  assert.doesNotMatch(render(), /btn-dashed[^>]*data-action="music"/);
});

// "Speaker keuken" was cut off at the edge of tabs that scrolled sideways.
test('the speaker tabs wrap instead of scrolling out of view', () => {
  assert.match(render(), /class="seg seg-wrap music-tabs"/);
  assert.doesNotMatch(css.match(/\.music-tabs \{[^}]*\}/)[0], /nowrap|overflow/);
});

test('every setting is under a heading that says what it is', () => {
  const clean = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim();
  const headings = (tab, lang) => {
    const html = render({ lang, state: { settings: true, settingsTab: tab } });
    const sections = html.slice(html.indexOf('id="sheet-title"')).split('<section').slice(1);
    return sections.map((section) => {
      const [, title, rest] = section.match(/^[^>]*>\s*(<div class="eyebrow[\s\S]*?<\/div>|<h3[\s\S]*?<\/h3>)([\s\S]*)/) || [];
      assert.ok(title, `${tab}: a section without a heading: ${section.slice(0, 90)}`);
      assert.ok(clean(rest), clean(title));
      return clean(title);
    });
  };
  assert.deepEqual(headings('device', 'en').slice(0, 4), ['Language and display', 'Start screen', 'Night screen', 'Doorbell']);
  assert.deepEqual(headings('device', 'nl').slice(0, 4), ['Taal en weergave', 'Startscherm', 'Nachtscherm', 'Deurbel']);
  assert.ok(headings('household', 'en').includes('Waste and parcels'));
  assert.ok(headings('care', 'en').length);
});
