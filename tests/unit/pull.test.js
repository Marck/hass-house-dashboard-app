import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EDIT_MAX_MS, EDIT_POLL_MS, isField, pullCloses, pullOffset, quietIn, QUIET_MS } from '../../app/frontend/js/pull.js';

const H = 800;

test('a sheet closes when pulled far enough, whatever the speed', () => {
  assert.equal(pullCloses({ dy: 140, ms: 500, moved: 1, height: H }), true, 'the cap: 140 px on a tall sheet');
  assert.equal(pullCloses({ dy: 100, ms: 500, moved: 1, height: 400 }), true, 'a quarter of a short sheet');
  assert.equal(pullCloses({ dy: 139, ms: 500, moved: 1, height: H }), false, 'just short of it springs back');
});

test('a quick flick closes it after a short pull; a slow short pull does not', () => {
  assert.equal(pullCloses({ dy: 40, ms: 16, moved: 15, height: H }), true);
  assert.equal(pullCloses({ dy: 40, ms: 100, moved: 15, height: H }), false);
  assert.equal(pullCloses({ dy: 20, ms: 16, moved: 15, height: H }), false, 'a flick that barely moved is a tap');
});

test('pulling up or not at all never closes, and the sheet never moves up', () => {
  for (const dy of [0, -50, NaN]) assert.equal(pullCloses({ dy, ms: 16, moved: 30, height: H }), false, String(dy));
  assert.equal(pullOffset(-30), 0);
  assert.equal(pullOffset(55), 55);
});

test('live updates wait while the screen is touched or still scrolling', () => {
  assert.equal(quietIn({ now: 10_000, touching: true, scrolledAt: 0 }), QUIET_MS, 'a finger on the screen');
  assert.equal(quietIn({ now: 10_000, touching: false, scrolledAt: 9_900 }), QUIET_MS - 100, 'a momentum scroll that just moved');
  assert.equal(quietIn({ now: 10_000, touching: false, scrolledAt: 10_000 - QUIET_MS }), 0, 'still long enough');
  assert.equal(quietIn({ now: 10_000, touching: false, scrolledAt: 0 }), 0, 'never scrolled');
  // Owner, 2026-12-17: taps on a menu closed it without applying. The click
  // after a release must land before a background render.
  assert.equal(quietIn({ now: 10_000, touching: false, pressing: true, scrolledAt: 0 }), QUIET_MS, 'a mouse button held');
  assert.equal(quietIn({ now: 10_000, touching: false, scrolledAt: 0, releasedAt: 9_990 }), QUIET_MS - 10, 'just let go');
  assert.equal(quietIn({ now: 10_000, touching: false, scrolledAt: 0, releasedAt: 10_000 - QUIET_MS }), 0, 'the click has landed');
});

test('live updates wait while a field has the focus, at most 5 minutes after the last typing', () => {
  const now = 1_000_000;
  assert.equal(quietIn({ now, touching: false, scrolledAt: 0, editedAt: now - 10 }), EDIT_POLL_MS, 'typing');
  assert.equal(quietIn({ now, touching: false, scrolledAt: 0, editedAt: now - EDIT_MAX_MS + 1 }), EDIT_POLL_MS, 'just inside');
  assert.equal(quietIn({ now, touching: false, scrolledAt: 0, editedAt: now - EDIT_MAX_MS }), 0, 'a field left open on a shared screen');
  assert.equal(quietIn({ now, touching: false, scrolledAt: 0, editedAt: 0 }), 0, 'no field has the focus');
  assert.equal(quietIn({ now, touching: true, scrolledAt: 0, editedAt: now }), QUIET_MS, 'a finger still counts');
});

test('a field is what a render would undo: text, select, textarea; not a switch, slider or button', () => {
  const el = (tagName, type, extra = {}) => ({ tagName, type, ...extra });
  for (const f of [el('INPUT', 'text'), el('INPUT', 'search'), el('INPUT', 'number'), el('INPUT', ''), el('INPUT', 'PASSWORD'), el('SELECT'), el('TEXTAREA'), el('DIV', undefined, { isContentEditable: true })]) {
    assert.equal(isField(f), true, `${f.tagName} ${f.type}`);
  }
  for (const f of [el('INPUT', 'checkbox'), el('INPUT', 'range'), el('INPUT', 'file'), el('BUTTON'), el('DIV'), null, {}]) {
    assert.equal(isField(f), false, `${f && f.tagName} ${f && f.type}`);
  }
});

test('data arriving in the background never renders directly (it would undo typing)', () => {
  const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
  const loaders = [...main.matchAll(/^function (load\w+)\(\) \{\n([\s\S]*?)^\}$/gm)];
  assert.ok(loaders.length >= 5, 'the loaders are found');
  for (const [, name, body] of loaders) assert.ok(!/\brender\(\)/.test(body), `${name} uses renderSoon()`);
  const adopt = /adopt\(config\) \{([\s\S]*?)\n {2}\},/.exec(main);
  assert.ok(adopt && !/\brender\(\)/.test(adopt[1]), 'a configuration from another device uses renderSoon()');
  assert.match(main, /function liveRefresh\(\) \{\n {2}const wait = quiet\(\);/, 'live updates use the same rule');
});

test('data arriving in the background keeps an open menu and an armed second tap (owner: buttons switched back)', () => {
  const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
  const route = /^function route\(\{ background = false \} = \{\}\) \{\n([\s\S]*?)^\}$/m.exec(main);
  assert.ok(route, 'route() takes background');
  const [before, after] = route[1].split('if (background) return;');
  assert.ok(after !== undefined, 'a background route returns before resetting the menu');
  assert.ok(!/s\.menu = null|s\.confirm = null/.test(before) && /s\.menu = null/.test(after) && /s\.confirm = null/.test(after));
  const live = /^function liveRefresh\(\) \{\n([\s\S]*?)^\}$/m.exec(main)[1];
  assert.match(live, /route\(\{ background: true \}\)/);
  assert.doesNotMatch(live, /route\(\)/);
  const adopt = /adopt\(config\) \{([\s\S]*?)\n {2}\},/.exec(main)[1];
  assert.match(adopt, /route\(\{ background: true \}\)/);
  assert.doesNotMatch(adopt, /route\(\)/);
});
