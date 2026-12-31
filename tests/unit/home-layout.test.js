import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edit, HOME_UNDER, planBeside } from '../../app/frontend/js/config.js';
import { defaultLock } from '../../app/frontend/js/lock.js';
import { startOnboarding } from '../../app/frontend/js/onboard.js';
import { appView } from '../../app/frontend/js/views/app.js';
import { render, setup } from './helpers.js';

// The home layouts the owner chose from mockups on 2026-12-23 (design review F4 and F9).
const slots = (html) => [...html.matchAll(/class="card-slot slot-(\w+)/g)].map((m) => m[1]);
const part = (html, from, to) => html.slice(html.indexOf(from), to ? html.indexOf(to) : undefined);
const top = (html) => part(html, '<header class="top">', '</header>');

test('landscape tablet and computer: lights, appliances and music beside the floor plan, the weather and tonight under it, the other cards below in their own order', () => {
  ['landscape', 'desktop'].forEach((layout) => {
    const html = render({ state: { layout } });
    const side = part(html, 'home-side', 'grid-home');
    assert.deepEqual(slots(side), ['attention', 'lights', 'machines', 'music'], layout);
    assert.deepEqual(slots(part(html, 'home-under', 'home-side')), HOME_UNDER, layout);
    assert.deepEqual(slots(part(html, 'grid-home')), ['week', 'irrigation'], layout);
    assert.ok(html.indexOf('class="card plan"') < html.indexOf('home-side'), layout);
    assert.equal(planBeside(layout), true);
  });
  ['tablet', 'phone'].forEach((layout) => {
    const other = render({ state: { layout } });
    assert.ok(!other.includes('home-split') && !planBeside(layout), layout);
    assert.deepEqual(slots(other), setup().cfg.cards.home, `${layout} keeps the user's order`);
  });
});

test('landscape tablet: without lights and music the floor plan has the full width', () => {
  const html = render({ state: { layout: 'landscape' }, tweak: (cfg) => { cfg.cards.home = ['week', 'tonight']; } });
  assert.ok(!html.includes('home-split'));
  assert.deepEqual(slots(html), ['week', 'tonight']);
});

test('landscape tablet: a card moves within its own column, and the arrows end where that column ends', () => {
  const html = render({ state: { layout: 'landscape', edit: true } });
  const arrow = (id, dir) => (html.match(new RegExp(`<button[^>]*data-action="card-move" data-arg="${id}" data-val="${dir}"[^>]*>`)) || [''])[0];
  [['attention', 'up'], ['music', 'down'], ['week', 'up'], ['irrigation', 'down'], ['weather', 'up'], ['tonight', 'down']].forEach(([id, dir]) => assert.match(arrow(id, dir), / disabled/, `${id} ${dir}`));
  [['attention', 'down'], ['lights', 'up'], ['lights', 'down'], ['music', 'up'], ['week', 'down'], ['irrigation', 'up'], ['machines', 'up'], ['machines', 'down'], ['tonight', 'up']].forEach(([id, dir]) => {
    assert.ok(arrow(id, dir), `${id} ${dir}`);
    assert.doesNotMatch(arrow(id, dir), / disabled/, `${id} ${dir}`);
  });
  const { cfg } = setup();
  cfg.cards.home = ['week', 'lights', 'irrigation', 'music'];
  assert.ok(edit.moveCard(cfg, 'home', 'week', 'down', true));
  assert.deepEqual(cfg.cards.home, ['irrigation', 'lights', 'week', 'music'], 'past the lights card, which is in the other column');
  assert.ok(!edit.moveCard(cfg, 'home', 'lights', 'up', true));
  cfg.cards.home = ['week', 'tonight'];
  assert.ok(!edit.moveCard(cfg, 'home', 'tonight', 'up', true), 'another place is a choice of its own, not a step up');
});

test('phone: the title is in the top bar on every screen, once, and language and theme are in the settings', () => {
  ['home', 'energy', 'network'].forEach((view) => {
    const html = render({ state: { layout: 'phone', view } });
    assert.equal((html.match(/<h1/g) || []).length, 1, view);
    assert.match(top(html), /<h1 class="top-title">/, view);
    assert.ok(!top(html).includes('data-action="menu"'), view);
    const wide = render({ state: { view } });
    assert.equal((wide.match(/<h1/g) || []).length, 1, view);
    assert.ok(!top(wide).includes('<h1') && top(wide).includes('data-action="menu"'), view);
  });
  const settings = part(render({ state: { layout: 'phone', settings: true } }), 'class="sheet has-tabs"');
  ['lang', 'theme'].forEach((action) => assert.ok(settings.includes(`data-action="${action}"`), action));
  const locked = render({ state: { layout: 'phone', locked: true, lock: { ...defaultLock(), enabled: true } } });
  assert.match(top(locked), /top-title[^]*data-action="unlock"/);
});

test('phone and landscape tablet: only what can be tapped is a chip; the other facts are one line of text', () => {
  const wide = render();
  ['phone', 'landscape'].forEach((layout) => {
    const html = render({ state: { layout } });
    const chips = part(html, 'home-chips', 'class="card plan"');
    assert.ok(chips.includes('chip-btn'), layout);
    assert.doesNotMatch(chips, /<span class="chip/, layout);
    const facts = part(html, 'class="home-facts"', 'class="people"');
    ['°C', 'House battery', 'Guard'].forEach((fact) => assert.ok(wide.includes(fact) && facts.includes(fact), `${layout} ${fact}`));
  });
  assert.ok(!render({ state: { layout: 'phone' } }).includes('person-batt'));
});

// The 21 degrees pill was cut in half at the edge of a row that scrolled sideways (owner, 2026-12-23).
test('landscape tablet: the people and the chips wrap instead of scrolling out of view', () => {
  const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
  const rules = css.match(/\.home-split \.(people|chips?|person)[^{]*\{[^}]*\}/g).join('');
  assert.doesNotMatch(rules, /nowrap|overflow/);
  assert.match(css, /\n\.chips \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\n\.people \{[^}]*flex-wrap: wrap/);
});

test('phone: the floors get their edit button once editing is on', () => {
  const has = (state) => render({ state: { layout: 'phone', ...state } }).includes('data-action="plan-edit"');
  assert.ok(!has({}));
  assert.ok(has({ edit: true }));
  assert.ok(has({ planEdit: true }), 'and never without a way out');
});

test('one theme choice, the same in the menu, the settings and the setup', () => {
  const choices = (html) => [...html.matchAll(/data-action="theme" data-arg="(\w+)"/g)].map((m) => m[1]);
  [{ menu: 'theme' }, { settings: true }, { onboard: startOnboarding() }].forEach((state) => {
    assert.deepEqual(choices(render({ state })), ['light', 'dark', 'auto'], JSON.stringify(state));
  });
  const { c } = setup({ state: { settings: true, theme: { mode: 'auto', manual: 'light' }, sun: 'unavailable' } });
  assert.ok(appView(c).includes('Sun state unavailable'), 'the settings say so when automatic cannot work');
});
