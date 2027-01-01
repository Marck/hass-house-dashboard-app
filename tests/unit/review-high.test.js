import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultLock, isBlocked } from '../../app/frontend/js/lock.js';
import { markBlocked } from '../../app/frontend/js/views/lock.js';
import { startOnboarding, stepsOf } from '../../app/frontend/js/onboard.js';
import { appView } from '../../app/frontend/js/views/app.js';
import { LAYOUTS, render, setup } from './helpers.js';

// The other high findings of the design review (2026-12-22): F5, F6, F7, F8 and F10.
const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
const states = (html) => [...html.matchAll(/class="data-state"><i class="dot ([\w-]+)"><\/i>([^<]+)</g)].map((m) => [m[1], m[2]]);

test('energy: the status comes before the artwork and the tiles, demo and live', () => {
  LAYOUTS.forEach((layout) => {
    const { c } = setup({ state: { layout, view: 'energy' } });
    const html = appView(c);
    assert.ok(html.indexOf('class="tile status"') > 0 && html.indexOf('class="tile status"') < html.indexOf('class="hero-art"'), layout);
  });
  const source = readFileSync(new URL('../../app/frontend/js/views/energy.js', import.meta.url), 'utf8');
  assert.ok(source.indexOf('${liveStatus(c)}') < source.indexOf('<div class="hero-art"><div class="chips">${d.weather'), 'live');
});

test('no button carries a state word: its text says what a tap does', () => {
  const words = { en: /\b(on|off)$/i, nl: /\b(aan|uit)$/i };
  ['en', 'nl'].forEach((lang) => LAYOUTS.forEach((layout) => [{}, { room: 'room_01' }].forEach((state) => {
    const html = render({ lang, state: { layout, ...state } });
    const texts = [...html.matchAll(/<button type="button" class="btn[^>]*>[^]*?<\/button>/g)].map((m) => m[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    assert.ok(texts.length > 3);
    // "Turn off" and "Turn power on" are commands; "AC off" could be either.
    texts.filter((x) => !x.startsWith('Turn ')).forEach((x) => assert.doesNotMatch(x, words[lang], `${lang} ${layout}`));
  })));
});

test('climate and string lights say their state beside the control, and offer only what makes sense', () => {
  const turnOff = (html, scene) => html.includes(`data-arg="${scene}"`);
  const { c, d } = setup();
  assert.ok(turnOff(appView(c), 'ac-off') && turnOff(appView(c), 'heating-off'));
  Object.values(d.climate).forEach((unit) => { unit.on = false; });
  assert.ok(!turnOff(appView(c), 'ac-off') && !turnOff(appView(c), 'heating-off'), 'nothing to turn off');
  [false, true].forEach((on) => {
    d.tonight.stringLights = on;
    assert.match(appView(c), new RegExp(`role="switch" aria-checked="${on}"[^>]*data-arg="string-lights"`));
  });
});

test('one data state, the same words everywhere: demo data never says live, and a lost connection says since when', () => {
  const check = (change, want) => ['home', 'energy', 'network'].forEach((view) => LAYOUTS.forEach((layout) => [null, 'room_01'].forEach((room) => {
    const { c, d, s } = setup({ state: { view, layout, room } });
    change(d, s);
    const html = appView(c);
    const found = states(html);
    assert.equal(found.length, room ? 2 : 1, `${view} ${layout}: beside the title, and in the sheet that covers it`);
    found.forEach(([dot, text]) => {
      assert.equal(dot, want[0]);
      assert.match(text, want[1]);
    });
    assert.ok(!html.includes('chip-demo'));
  })));
  check(() => {}, ['is-warn', /^Demo, /]);
  check((d) => { d.live = true; }, ['is-ok', /^Live, /]);
  check((d, s) => { d.live = true; s.downAt = new Date(new Date().setHours(9, 5)); }, ['is-off', /^Offline since 0?9:05/]);
  check((d, s) => { d.live = true; s.downAt = new Date(2026, 2, 3, 9, 5); }, ['is-off', /^Offline since .*2026.*9:05/]);
});

test('while locked, exactly the controls that refuse a tap are marked', () => {
  const el = (attr, name, cls) => {
    const node = { attrs: { [attr]: name }, marks: 0, getAttribute: (n) => node.attrs[n] || null, setAttribute: (n, v) => { node.attrs[n] = v; }, parentElement: { classList: { add: (c) => { node.parentCls = c; } } }, matches: (sel) => sel.split(', ').includes(cls), querySelector: () => null, insertAdjacentHTML: () => { node.marks += 1; } };
    return node;
  };
  const make = () => [el('data-action', 'light', '.light'), el('data-action', 'room-config', '.btn'), el('data-input', 'climate-target', '.thermo-input'), el('data-action', 'room', ''), el('data-action', 'unlock', '.btn')];
  const lock = { ...defaultLock(), enabled: true };
  ['all', 'nolights', 'settings'].forEach((scope) => {
    const nodes = make();
    markBlocked({ querySelectorAll: () => nodes }, { lock: { ...lock, scope }, locked: true });
    nodes.forEach((node) => {
      const name = node.attrs['data-action'] || node.attrs['data-input'];
      assert.equal(node.attrs['aria-disabled'] === 'true', isBlocked({ ...lock, scope }, true, name), `${scope} ${name}`);
      if (name === 'climate-target') assert.equal(node.parentCls === 'is-blocked', scope !== 'settings', scope);
      if (!node.attrs['aria-disabled']) assert.equal(node.marks, 0, `${scope} ${name}`);
    });
  });
  const open = make();
  markBlocked({ querySelectorAll: () => open }, { lock, locked: false });
  assert.ok(open.every((node) => !node.attrs['aria-disabled'] && !node.marks));
  assert.match(css, /\.is-locked \[aria-disabled="true"\] \{ opacity:/);
  assert.match(css, /\.is-locked \.thermo-input\[aria-disabled="true"\] \{ opacity: 0; \}/, 'the invisible slider stays invisible');
});

test('setup: the buttons stay in view and keep their order; the last step has no skip', () => {
  const first = startOnboarding();
  stepsOf(first).forEach((step, i, all) => {
    const html = render({ state: { onboard: { ...first, step: i } } });
    const nav = html.slice(html.indexOf('class="onboard-nav"'));
    const order = [...nav.matchAll(/data-action="onboard-(back|skip|next)"/g)].map((m) => m[1]);
    assert.deepEqual(order, ['back', 'skip', 'next'].filter((x) => (x !== 'back' || i > 0) && (x !== 'skip' || i < all.length - 1)), step);
  });
  assert.match(css, /\n\.onboard-nav \{[^}]*position: sticky; bottom: calc\(-1 \* var\(--sheet-pb\)\)/);
});
