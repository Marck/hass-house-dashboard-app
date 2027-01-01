import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { TEXT, clock, langOf, noteOf, stay } from '../../app/frontend/js/away.js';

const read = (path) => readFileSync(new URL(`../../app/frontend/${path}`, import.meta.url), 'utf8');
const FILES = ['/away.html', '/css/away.css', '/js/away.js'];

/** The service worker with a browser's caches and a network of our own: `net(path)` answers, or throws when there is no way to the server. */
function worker({ net, names = [], version = '1.2.3 abc' } = {}) {
  const on = {};
  const stores = new Map(names.map((name) => [name, new Map()]));
  const timers = [];
  const res = (status, body) => ({ status, body, ok: status < 400 });
  const asked = [];
  const fetch = async (request) => {
    asked.push(request.url);
    return net(new URL(request.url).pathname, res);
  };
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return {
      async addAll(requests) {
        for (const request of requests) {
          const answer = await fetch(request);
          if (!answer.ok) throw new TypeError('not ok'); // as Cache.addAll does
          stores.get(name).set(new URL(request.url).pathname, answer);
        }
      },
    };
  };
  const self = { location: { href: `https://dash.example/sw.js?v=${encodeURIComponent(version)}` }, skipped: false, addEventListener: (name, fn) => { on[name] = fn; }, skipWaiting: async () => { self.skipped = true; } };
  runInNewContext(read('sw.js'), {
    self, fetch, URL, Response: { error: () => res(0, 'browser error') }, setTimeout: (fn, ms, value) => { timers.push({ ms, late: () => fn(value) }); },
    Request: class { constructor(path, init) { Object.assign(this, { url: new URL(path, self.location.href).href, ...init }); } },
    caches: {
      open, keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name),
      match: async (path, { cacheName }) => (stores.get(cacheName) || new Map()).get(path),
    },
  });
  const wait = async (name) => { let work = null; on[name]({ waitUntil: (p) => { work = p; } }); await work; };
  /** What the browser gets: the worker's answer, or undefined when it leaves the request alone. */
  const ask = (path, { mode = 'cors', method = 'GET' } = {}) => {
    let answer;
    on.fetch({ request: { url: `https://dash.example${path}`, mode, method }, respondWith: (p) => { answer = p; } });
    return answer;
  };
  return { self, stores, timers, asked, install: () => wait('install'), activate: () => wait('activate'), ask, navigate: (path = '/') => ask(path, { mode: 'navigate' }) };
}
const up = (path, res) => res(200, `server ${path}`);

test('it keeps three files per build, none of them part of the dashboard, and drops the ones of an older build', async () => {
  const w = worker({ net: up, names: ['hhd-away-1.2.2 old'] });
  await w.install();
  await w.activate();
  assert.deepEqual([...w.stores.keys()], ['hhd-away-1.2.3 abc']);
  assert.deepEqual([...w.stores.values()].map((kept) => [...kept.keys()]), [FILES]);
  assert.ok(w.self.skipped);
});

test('with a server there the answer is the server\'s, a way to the sign-in page too', async () => {
  const w = worker({ net: up });
  await w.install();
  assert.equal((await w.navigate()).body, 'server /');
  for (const status of [0, 302, 401, 404, 500]) { // 0: a redirect, which the browser follows by itself
    const other = worker({ net: (path, res) => (FILES.includes(path) ? up(path, res) : res(status, 'own')) });
    await other.install();
    assert.deepEqual([(await other.navigate()).status, (await other.navigate()).body], [status, 'own'], String(status));
  }
});

test('no way to the server, an ingress with nobody behind it, or no answer: the page that waits', async () => {
  let net = up;
  const w = worker({ net: (path, res) => net(path, res) });
  await w.install();
  net = () => { throw new TypeError('no network'); };
  assert.equal((await w.navigate()).body, 'server /away.html');
  assert.equal((await w.navigate('/?x=1')).body, 'server /away.html');
  for (const status of [502, 503, 504]) {
    net = (path, res) => res(status, 'ingress');
    assert.equal((await w.navigate()).body, 'server /away.html', String(status));
  }
  net = () => new Promise(() => {});
  const silent = w.navigate();
  w.timers.at(-1).late();
  assert.equal((await silent).body, 'server /away.html');
  assert.equal(w.timers.at(-1).ms, 15_000);
  const before = w.asked.length;
  assert.equal((await w.ask('/js/away.js')).body, 'server /js/away.js');
  assert.equal(w.asked.length, before, 'its own files never wait for the network');
});

test('without the kept page the browser gets what there was', async () => {
  const w = worker({ net: (path, res) => res(503, 'ingress') });
  await assert.rejects(w.install(), /not ok/);
  assert.equal((await w.navigate()).body, 'ingress');
  const gone = worker({ net: () => { throw new TypeError('no network'); } });
  assert.equal((await gone.navigate()).body, 'browser error');
});

test('every other request is left alone', async () => {
  const w = worker({ net: up });
  await w.install();
  for (const path of ['/js/main.js', '/css/app.css', '/api/ha/stream', '/api/me', '/healthz', '/icon.png']) assert.equal(w.ask(path), undefined, path);
  for (const path of ['/pair.html', '/welcome.html', '/auth/login', '/auth/callback?code=x']) assert.equal(w.navigate(path), undefined, path);
  assert.equal(w.ask('/', { mode: 'navigate', method: 'POST' }), undefined);
});

test('the page loads only what is kept, and the dashboard shares nothing with it', () => {
  const html = read('away.html');
  const loads = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(loads.sort(), ['/css/away.css', '/js/away.js']);
  assert.ok(!/^import |import\(/m.test(read('js/away.js')));
  assert.ok(!/url\(|@import/.test(read('css/away.css')));
  assert.match(html, /default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'/);
});

test('the words, the clock and the note of the page that waits', () => {
  assert.deepEqual(Object.keys(TEXT.nl), Object.keys(TEXT.en));
  Object.values(TEXT).forEach((text) => assert.ok(text.since.includes('{time}')));
  assert.equal(clock(new Date(2026, 0, 1, 3, 4)), '03:04');
  assert.deepEqual([langOf('{"lang":"nl"}', 'en-US'), langOf(null, 'nl-BE'), langOf('{"lang":"toString"}', 'fr'), langOf('x', undefined)], ['nl', 'nl', 'en', 'en']);
  assert.deepEqual([0, 1, 3, 50].map(stay), [0, 10_000, 30_000, 60_000], 'longer after each time that only led back here');
  assert.deepEqual(noteOf('{"since":5,"tries":2}', 9), { since: 5, tries: 2 });
  for (const bad of [null, 'x', '{}', '[]', '{"since":10,"tries":0}', '{"since":5,"tries":-1}', '{"since":5,"tries":"1"}']) assert.deepEqual(noteOf(bad, 9), { since: 9, tries: 0 }, String(bad));
});
