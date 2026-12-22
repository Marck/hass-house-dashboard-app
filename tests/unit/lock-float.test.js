import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultLock } from '../../app/frontend/js/lock.js';
import { icon } from '../../app/frontend/js/icons.js';
import { render } from './helpers.js';

test('with the lock on, the lock control is on every screen and above every sheet', () => {
  const lock = { ...defaultLock(), enabled: true };
  [{}, { view: 'energy' }, { view: 'network' }, { room: 'room_01' }, { settings: true }, { grouping: true }, { layout: 'phone' }].forEach((state) => {
    [false, true].forEach((locked) => {
      const html = render({ state: { ...state, lock, locked } });
      const at = html.indexOf('class="lock-float"');
      const where = `${JSON.stringify(state)} locked=${locked}`;
      assert.ok(at > 0, `${where}: no lock control`);
      // Rendered after any sheet, so a sheet never covers it.
      assert.ok(at > html.lastIndexOf('class="sheet'), `${where}: the lock is under a sheet`);
      assert.ok(html.includes(locked ? 'data-action="unlock"' : 'data-action="lock-now"'), where);
    });
  });
  assert.ok(!render().includes('lock-float'), 'no lock control while the lock is off');
});

test('the settings icon is a toothed wheel, not the sun', () => {
  assert.notEqual(icon('gear'), icon('sun'));
  assert.ok((icon('gear').match(/L/g) || []).length >= 24, 'a wheel with teeth');
});

// Measured on a 1024x768 tablet and a phone (2026-12-22): the lock was 7 px above the
// settings button. These keep both on the same row by construction, not by pixel values.
const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
const rule = (sel) => (css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`)) || [])[2] || '';

test('the floating lock sits on the top bar row: same top, height and side margin as the page', () => {
  assert.match(rule('.page'), /padding: var\(--page-y\) var\(--page-x\)/);
  assert.match(rule('.top'), /min-height: var\(--top-h\)/);
  const lock = rule('.lock-float');
  assert.match(lock, /top: calc\([^;]*var\(--page-y\)/);
  assert.match(lock, /right: calc\([^;]*var\(--page-x\)/);
  assert.match(lock, /height: var\(--top-h\)/);
  assert.match(lock, /align-items: center/);
  assert.doesNotMatch(css, /\.page \{ padding: \d/, 'a screen size sets the variables, not its own padding');
});

test('a sheet keeps its close button in view while it scrolls', () => {
  assert.match(rule('.sheet'), /overflow-y: auto/);
  assert.match(rule('.sheet-close'), /position: sticky/);
});
