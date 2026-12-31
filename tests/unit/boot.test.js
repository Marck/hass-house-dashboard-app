import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/frontend/js/boot.js', import.meta.url), 'utf8');

/** Run boot.js against a stand-in window and return its error handler and the banner. */
function boot(prefs = null) {
  const handlers = {};
  const set = {};
  const banner = { className: 'fatal' };
  const line = { textContent: '' };
  const close = {};
  const window = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    localStorage: { getItem: () => (prefs ? JSON.stringify(prefs) : null) },
  };
  const document = {
    getElementById: (id) => ({ fatal: banner, 'fatal-text': line, 'fatal-close': close }[id] || null),
    querySelector: () => ({ setAttribute: (name, value) => { set.bar = value; } }),
    documentElement: { setAttribute: (name, value) => { set[name] = value; } },
  };
  window.window = window;
  vm.runInNewContext(source, { window, document, JSON, String });
  return { onError: (event) => handlers.error({ target: window, ...event }), banner, line, close, handlers, window, set };
}

test('an error from a dashboard script is shown with its file and line', () => {
  const { onError, banner, line, close } = boot();
  onError({ message: 'TypeError: x is undefined', filename: 'https://host.example/js/views/music.js?v=1', lineno: 42 });
  assert.equal(line.textContent, 'TypeError: x is undefined (music.js:42)');
  assert.match(banner.className, /is-visible/);
  close.onclick();
  assert.equal(banner.className, 'fatal', 'it can be closed: it lies over the top bar');
});

test('an opaque error from a script that is not ours is not shown', () => {
  const { onError, banner, line } = boot();
  onError({ message: 'Script error.', filename: '', lineno: 0 });
  onError({ message: '', lineno: 0 });
  assert.equal(line.textContent, '');
  assert.ok(!/is-visible/.test(banner.className), 'a working dashboard got a red bar');
});

test('a file that does not load is still reported', () => {
  const { handlers, line } = boot();
  handlers.error({ target: { nodeName: 'SCRIPT', src: 'https://host.example/js/main.js' } });
  assert.equal(line.textContent, 'Could not load main.js');
});

test('a picture that does not come is not an error: a camera is off, a person keeps the icon', () => {
  const { handlers, line } = boot();
  handlers.error({ target: { nodeName: 'IMG', src: '/api/ha/camera/camera.baby?w=640&t=3' } });
  handlers.error({ target: { nodeName: 'IMG', src: '/api/ha/avatar/person.one' } });
  assert.equal(line.textContent, '');
  handlers.error({ target: { nodeName: 'LINK', href: '/css/app.css' } });
  assert.equal(line.textContent, 'Could not load app.css', 'any other file still is');
});

test('a dashboard that was dark the last time starts dark, before the sun is known', () => {
  const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
  const dark = { 'data-theme': 'dark', bar: /THEME_COLORS = \{[^}]*dark: '(#[0-9a-f]+)'/.exec(main)[1] };
  assert.deepEqual(boot({ mode: 'auto', drawn: 'dark' }).set, dark);
  assert.deepEqual(boot({ mode: 'manual', manual: 'dark' }).set, dark);
  assert.deepEqual(boot({ mode: 'manual', manual: 'light', drawn: 'dark' }).set, {}, 'light was chosen');
  assert.deepEqual(boot({ mode: 'auto', drawn: 'light' }).set, {});
  assert.deepEqual(boot().set, {}, 'the first visit');
  assert.match(main, /const savePrefs = .*JSON\.stringify\(\{ lang: s\.lang.*\bdrawn \}\)/, 'the dashboard stores what it showed');
});
