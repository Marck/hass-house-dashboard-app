import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../app/frontend/css/app.css', import.meta.url), 'utf8');
const phone = /@media \(max-width: 699px\)[^{]*\{([\s\S]*?)\n\}/.exec(css)[1];

test('on a phone every grid column may get narrower than its content', () => {
  const columns = phone.match(/grid-template-columns:[^;]+/g);
  assert.ok(columns.length > 5);
  // A bare 1fr never shrinks below its longest word: the card then sticks out and the page moves sideways.
  columns.forEach((rule) => assert.ok(!/\b1fr\b/.test(rule.replace(/minmax\(.*\)/, '')), rule));
});

test('a message may use the width of a phone', () => {
  const toast = /\.toast \{([^}]*)\}/.exec(css)[1];
  assert.match(toast, /width: max-content/); // left: 50% alone leaves it half of the screen
  assert.match(toast, /max-width: calc\(100% - 32px\)/);
});

test('a select looks the same in every browser', () => {
  // An iPhone's own select is 35px high whatever min-height says, and has no border.
  const own = /\n\.select \{([^}]*)\}/.exec(css)[1];
  assert.match(own, /-webkit-appearance: none; appearance: none/);
  assert.match(own, /padding-right: 38px/); // room for the arrow
});

test('in a row of settings a switch stays beside its text on a phone', () => {
  const room = 320 - 2 * 16 - 2 * 16; // the narrowest phone, minus the sheet's and the tile's sides
  const toggle = Number(/\n\.toggle \{[^}]*width: (\d+)px/.exec(css)[1]);
  const basis = Number(/\.ed-row > \.ed-name \{ flex: 1 1 (\d+)px/.exec(phone)[1]);
  assert.ok(38 + 10 + basis + 10 + toggle <= room, 'icon, text and switch fit in one row');
});
