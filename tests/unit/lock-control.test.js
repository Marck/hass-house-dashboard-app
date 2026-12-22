import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultLock } from '../../app/frontend/js/lock.js';
import { icon } from '../../app/frontend/js/icons.js';
import { render, setup } from './helpers.js';
import { appView } from '../../app/frontend/js/views/app.js';

// Design review (2026-12-22): the floating lock overlapped the settings button in Dutch and
// covered content while scrolling. It is now a top bar item, repeated in each sheet's bar.
const sheetBars = (html) => html.split('class="sheet-bar"').slice(1).map((part) => part.slice(0, part.indexOf('</div>')));
const topActions = (html) => { const at = html.indexOf('class="top-actions"'); return html.slice(at, html.indexOf('</header>', at)); };

test('with the lock on, the lock control is in the top bar and in every sheet\'s bar, never floating', () => {
  const lock = { ...defaultLock(), enabled: true };
  [{}, { view: 'energy' }, { view: 'network' }, { room: 'room_01' }, { settings: true }, { grouping: true }, { layout: 'phone' }].forEach((state) => {
    [false, true].forEach((locked) => {
      const html = render({ state: { ...state, lock, locked } });
      const where = `${JSON.stringify(state)} locked=${locked}`;
      const control = locked ? 'data-action="unlock"' : 'data-action="lock-now"';
      assert.ok(topActions(html).includes(control), `${where}: not in the top bar`);
      assert.ok(!html.includes('lock-float'), `${where}: still floating`);
      // A sheet covers the top bar, so the sheet's own bar carries the control.
      const bars = sheetBars(html);
      bars.forEach((bar) => {
        assert.ok(bar.includes(control), `${where}: a sheet without the lock control`);
        assert.ok(bar.indexOf(control) < bar.indexOf('sheet-close'), `${where}: the lock sits before close`);
      });
      // Settings are blocked while locked, so that sheet is not drawn then.
      if (state.room || (state.settings && !locked)) assert.equal(bars.length, 1, `${where}: the sheet has its bar`);
    });
  });
  const off = render({ state: { settings: true } });
  assert.ok(!off.includes('data-action="lock-now"') && !off.includes('data-action="unlock"'), 'no lock control while the lock is off');
  assert.equal(sheetBars(off).length, 1, 'the bar and its close button are there without the lock too');
});

test('the PIN pads keep their close button in a bar of their own, without the lock control', () => {
  const lock = { ...defaultLock(), enabled: true, method: 'pin' };
  const html = render({ state: { lock, locked: true, pinPad: true, pinEntry: '' } });
  const bars = sheetBars(html.slice(html.indexOf('pinpad')));
  assert.equal(bars.length, 1);
  assert.ok(bars[0].includes('pin-cancel') && !bars[0].includes('data-action="unlock"'));
});

test('the "Demo data" chip shows in demo mode only', () => {
  assert.ok(topActions(render()).includes('chip-demo'));
  const live = setup({});
  live.c.d.live = true;
  assert.ok(!topActions(appView(live.c)).includes('chip-demo'), 'live data is not labelled demo');
});

test('the settings icon is a toothed wheel, not the sun', () => {
  assert.notEqual(icon('gear'), icon('sun'));
  assert.ok((icon('gear').match(/L/g) || []).length >= 24, 'a wheel with teeth');
});

// Measured on a 1024x768 tablet and a phone (2026-12-22): the lock was 7 px above the
// settings button. These keep both on the same row by construction, not by pixel values.
const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
const rule = (sel) => (css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`)) || [])[2] || '';

test('the top bar keeps the page\'s rhythm and makes room for the lock on a landscape tablet', () => {
  assert.match(rule('.page'), /padding: var\(--page-y\) var\(--page-x\)/);
  assert.match(rule('.top'), /min-height: var\(--top-h\)/);
  assert.doesNotMatch(css, /\.page \{ padding: \d/, 'a screen size sets the variables, not its own padding');
  assert.doesNotMatch(css, /lock-float|\.has-lock \.top \{ padding/, 'no floating lock and no space kept free for it');
  const landscape = (css.match(/@media \(max-width: 1099px\) \{[^@]*/g) || []).join('');
  assert.match(landscape, /\.has-lock \.btn-compact span \{ display: none; \}/);
});

test('a sheet\'s bar is a sticky row of its own at the sheet\'s top edge, so no control scrolls beside it', () => {
  assert.match(rule('.sheet'), /overflow-y: auto/);
  const bar = rule('.sheet-bar');
  assert.match(bar, /position: sticky/);
  assert.match(bar, /top: calc\(-1 \* var\(--sheet-pt\)\)/, 'stuck at the sheet\'s edge, not inside its padding');
  assert.match(bar, /margin: calc\(-1 \* var\(--sheet-pt\)\) calc\(-1 \* var\(--sheet-px\)\) 0/, 'full width, from the top edge');
  assert.match(bar, /background: /, 'opaque, so content scrolls under it');
  assert.doesNotMatch(rule('.sheet-close'), /sticky|margin/, 'the close button is no longer an overlay of its own');
  assert.match(rule('.sheet-head'), /margin: 0 0 18px/, 'the title no longer keeps space free for the close button');
});
