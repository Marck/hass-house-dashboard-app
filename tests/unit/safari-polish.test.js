// Small flaws found in Safari on a simulated tablet: how names wrap, icon sizes, the settings' glow and the temperature scale.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { thermoScale } from '../../app/frontend/js/charts.js';
import { setup, render } from './helpers.js';

const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');

test('only a name of one word may be hyphenated on the network map', () => {
  const names = [...render({ state: { view: 'network' } }).matchAll(/<span class="dev-text"><b( class="is-word")?>([^<]+)<\/b>/g)];
  assert.ok(names.some(([, word]) => word) && names.some(([, word]) => !word));
  for (const [, word, name] of names) assert.equal(Boolean(word), !/\s/.test(name), name);
  const hyphenated = [...css.matchAll(/^\s*([^{}\n]+) \{[^}]*[^-]hyphens: auto/gm)].flatMap((m) => m[1].split(', '));
  assert.deepEqual(hyphenated.filter((selector) => /dev/.test(selector)), ['.dev-text > .is-word']);
});

test('the drawing fills its card, the icons in its labels keep their own size', () => {
  assert.doesNotMatch(css, /\.property-art svg/);
  assert.match(css, /\.property-art > svg \{ width: 100%/);
});

test('the glow of the settings ends above the tab row; other sheets keep theirs', () => {
  assert.match(render({ state: { settings: true, settingsTab: 'device' } }), /class="sheet has-tabs"/);
  assert.match(render({ state: { room: 'room_01' } }), /class="sheet"/);
});

test('no number of the temperature scale touches the target', () => {
  const { c } = setup();
  for (const target of [20.5, 21, 21.5, 22]) {
    const svg = thermoScale({ min: 12, max: 28, target, current: 21 }, c.f, '', 'x');
    const xs = [...svg.matchAll(/class="chart-text" x="([\d.]+)" y="14"/g)].map((m) => Number(m[1]));
    const at = Number(svg.match(/class="thermo-target" x="([\d.]+)"/)[1]);
    assert.ok(xs.length > 4);
    const step = xs[1] - xs[0]; // two degrees
    for (const x of xs) assert.ok(Math.abs(x - at) > step * 0.76, `${target}: a number at ${x} beside ${at}`);
  }
  // A radiator's scale is longer, so its numbers stand closer together; the target stays as wide.
  for (const target of [18.5, 19, 19.5, 20]) {
    const svg = thermoScale({ min: 5, max: 30, target, current: 18 }, c.f, '', 'x');
    const at = Number(svg.match(/class="thermo-target" x="([\d.]+)"/)[1]);
    const near = Math.min(...[...svg.matchAll(/class="chart-text" x="([\d.]+)" y="14"/g)].map((m) => Math.abs(Number(m[1]) - at)));
    assert.ok(near > 36, `${target}: ${near} units between the target and the number beside it`);
  }
});

test('a switch is drawn 36 px high and can be touched 44 px high', () => {
  const height = Number(/^\.toggle \{[^}]*height: (\d+)px/m.exec(css)[1]);
  const extra = Number(/^\.toggle::before \{[^}]*position: absolute; inset: -(\d+)px 0/m.exec(css)[1]);
  assert.ok(height + 2 * extra >= 44, `${height} + 2 x ${extra}`);
});

test('on a phone on its side the camera cut-out covers nothing', () => {
  const page = /^\.page \{[^}]*padding: ([^;]+);/m.exec(css)[1];
  assert.match(page, /max\(var\(--page-x\), env\(safe-area-inset-right, 0px\)\).*max\(var\(--page-x\), env\(safe-area-inset-left, 0px\)\)/);
  // Any rule after this one that sets the sides again would undo it.
  for (const [, body] of css.matchAll(/^\s*\.page \{([^}]*)\}/gm)) if (!body.includes(page)) assert.doesNotMatch(body, /padding(-left|-right)?:/);
  const nav = /\.nav \{ position: fixed;([^}]*)\}/.exec(css)[1];
  for (const side of ['left', 'right', 'bottom']) assert.match(nav, new RegExp(`${side}: max\\(12px, env\\(safe-area-inset-${side}, 0px\\)\\)`));
  const sheet = /\.sheet \{ --sheet-top: 10px;([^}]*)\}/.exec(css)[1];
  assert.match(sheet, /--sheet-px: max\(16px, env\(safe-area-inset-left, 0px\), env\(safe-area-inset-right, 0px\)\)/);
});

test('after a touch only a text field wears the focus ring; a key brings the ring back', () => {
  const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
  assert.match(css, /\n\.by-touch :focus:not\(\[type="text"\]\) \{ outline: none; \}/);
  for (const [rule] of css.matchAll(/^.*:focus-within.*var\(--focus\).*$/gm)) assert.match(rule, /^:root:not\(\.by-touch\) /);
  assert.match(main, /'pointerdown', \(\) => document\.documentElement\.classList\.add\('by-touch'\), true/);
  assert.match(main, /classList\.remove\('by-touch'\)/);
});

test('the page is higher than the screen from its first paint', () => {
  // When a page becomes scrollable later, Safari 15 can leave its top empty until somebody scrolls.
  const [, more] = css.match(/^html \{ min-height: calc\(100% \+ (\d+)px\)/m) || [];
  assert.ok(Number(more) > 0, 'html is always higher than the screen');
  assert.ok(Number(more) <= 4, 'and a short page does not visibly scroll');
});
