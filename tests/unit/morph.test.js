// The background patch (morph.js) against a small stand-in for the DOM: what
// did not change keeps its node, what changed is updated in place, and the
// field with the focus is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { morphChildren } from '../../app/frontend/js/morph.js';

class FakeNode {
  constructor(nodeType, nodeName) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.childNodes = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.nodeValue = null;
    this.value = '';
    this.checked = false;
    this.selectedIndex = -1;
  }

  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  detach(node) {
    if (node.parentNode) node.parentNode.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
    node.parentNode = this;
  }
  appendChild(node) { this.detach(node); this.childNodes.push(node); return node; }
  replaceChild(node, old) {
    this.detach(node);
    this.childNodes[this.childNodes.indexOf(old)] = node;
    old.parentNode = null;
    return old;
  }
  removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); node.parentNode = null; return node; }
}

function el(tag, attrs = {}, ...kids) {
  const node = new FakeNode(1, tag.toUpperCase());
  for (const [name, value] of Object.entries(attrs)) {
    // As parsed markup: the value attribute is also the starting value.
    if (name === 'value') node.value = value;
    if (name === 'checked' || name === 'selectedIndex') node[name] = value;
    else node.setAttribute(name, value);
  }
  kids.forEach((kid) => node.appendChild(typeof kid === 'string' ? text(kid) : kid));
  return node;
}
function text(value) {
  const node = new FakeNode(3, '#text');
  node.nodeValue = value;
  return node;
}
const frag = (...kids) => el('fragment', {}, ...kids);

/** A page with a light tile and an open sheet holding a form. */
function page({ light = 'off', name = 'Living room', extra = false } = {}) {
  return frag(
    el('div', { class: 'page' },
      el('button', { class: `tile is-${light}`, 'data-fid': 'light:1', 'aria-pressed': String(light === 'on') }, `Light ${light}`),
      ...(extra ? [el('p', { class: 'note' }, 'New')] : [])),
    el('div', { class: 'sheet', role: 'dialog' },
      el('input', { type: 'text', 'data-fid': 'name', value: name }),
      el('select', { 'data-fid': 'icon', selectedIndex: 0 }, el('option', { value: 'a' }, 'A'), el('option', { value: 'b' }, 'B'))));
}

test('a live change updates the changed tile and leaves every other node in place', () => {
  const root = el('main');
  morphChildren(root, page());
  const [pg, sheet] = root.childNodes;
  const [tile] = pg.childNodes;
  const [input, select] = sheet.childNodes;

  morphChildren(root, page({ light: 'on' }));

  assert.equal(root.childNodes[0], pg);
  assert.equal(root.childNodes[1], sheet, 'the open sheet is the same node');
  assert.equal(sheet.childNodes[0], input);
  assert.equal(sheet.childNodes[1], select);
  assert.equal(pg.childNodes[0], tile, 'the tile is updated in place, not replaced');
  assert.equal(tile.getAttribute('class'), 'tile is-on');
  assert.equal(tile.getAttribute('aria-pressed'), 'true');
  assert.equal(tile.childNodes[0].nodeValue, 'Light on');
});

test('the focused field keeps what the user typed and its open picker', () => {
  const root = el('main');
  morphChildren(root, page());
  const input = root.childNodes[1].childNodes[0];
  input.value = 'Living room abc';

  morphChildren(root, page({ light: 'on', name: 'Something else' }), input);
  assert.equal(input.value, 'Living room abc');
  assert.equal(input.getAttribute('value'), 'Living room', 'not even its attributes change');

  const select = root.childNodes[1].childNodes[1];
  select.selectedIndex = 1;
  const options = [...select.childNodes];
  morphChildren(root, page({ light: 'off' }), select);
  assert.equal(select.selectedIndex, 1);
  assert.deepEqual(select.childNodes, options);
});

test('a field without the focus shows what the markup says, as after a full render', () => {
  const root = el('main');
  morphChildren(root, page());
  const input = root.childNodes[1].childNodes[0];
  input.value = 'left over';
  morphChildren(root, page({ name: 'Kitchen' }));
  assert.equal(input.value, 'Kitchen');
  assert.equal(input.getAttribute('value'), 'Kitchen');
});

test('added and removed nodes; a different control is replaced, never reused', () => {
  const root = el('main');
  morphChildren(root, page());
  const pg = root.childNodes[0];
  morphChildren(root, page({ extra: true }));
  assert.equal(pg.childNodes.length, 2);
  assert.equal(pg.childNodes[1].getAttribute('class'), 'note');
  morphChildren(root, page());
  assert.equal(pg.childNodes.length, 1);

  const tile = pg.childNodes[0];
  const other = frag(el('div', { class: 'page' }, el('button', { class: 'tile', 'data-fid': 'light:2' }, 'x')));
  morphChildren(root, other);
  assert.equal(root.childNodes.length, 1, 'the sheet is gone');
  assert.notEqual(root.childNodes[0].childNodes[0], tile, 'another data-fid is another control');
  assert.equal(root.childNodes[0].childNodes[0].getAttribute('data-fid'), 'light:2');
});

test('a data-style node keeps the style that applyStyles set', () => {
  const root = el('main');
  morphChildren(root, frag(el('i', { 'data-style': 'width:10%' })));
  const bar = root.childNodes[0];
  bar.setAttribute('style', 'width: 10%;');
  morphChildren(root, frag(el('i', { 'data-style': 'width:20%', title: 't' })));
  assert.equal(bar.getAttribute('style'), 'width: 10%;', 'applyStyles rewrites it right after');
  assert.equal(bar.getAttribute('data-style'), 'width:20%');
  morphChildren(root, frag(el('i', { title: 't' })));
  assert.equal(bar.getAttribute('style'), null, 'without data-style a left-over style goes');
});

test('background renders patch; a tap still draws afresh', () => {
  const src = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
  const body = (name) => src.slice(src.indexOf(`function ${name}(`), src.indexOf('\n}\n', src.indexOf(`function ${name}(`)));
  assert.match(body('liveRefresh'), /render\(\{ patch: true \}\)/);
  assert.match(body('renderWhenQuiet'), /render\(\{ patch: true \}\)/);
  assert.match(body('render'), /morphChildren\(root, fresh\.content, active && isField\(active\) \? active : null\)/);
  assert.equal(src.split('render({ patch: true })').length - 1, 2, 'only the two background paths patch');
});

test('a left-over style is emptied, not removed: Safari 15 refuses to remove one', () => {
  const root = frag(el('i', { style: 'width: 10%;' }));
  const [bar] = root.childNodes;
  bar.style = { cssText: 'width: 10%;' };
  const removed = [];
  bar.removeAttribute = (name) => removed.push(name);
  morphChildren(root, frag(el('i', {})));
  assert.deepEqual([bar.style.cssText, removed], ['', []]);
});
