import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfigSync } from '../../app/frontend/js/sync.js';

/** A backend with one stored configuration and revisions, as app/backend/config-store.js answers. */
function backend(stored = null) {
  const server = { revision: stored ? 1 : 0, config: stored, puts: 0, delay: null, slowGet: null };
  async function fetch(url, opts = {}) {
    assert.equal(url, '/api/config');
    const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
    if (!opts.method) {
      // The answer is what the backend held when the request arrived, however late it comes back.
      const held = { revision: server.revision, config: server.config };
      if (server.slowGet) await server.slowGet;
      return reply(200, held);
    }
    server.puts += 1;
    if (server.delay) await server.delay;
    const body = JSON.parse(opts.body);
    if (body.revision !== server.revision) return reply(409, { revision: server.revision, config: server.config });
    server.revision += 1;
    server.config = body.config;
    return reply(200, { revision: server.revision });
  }
  return { server, fetch };
}

/** One browser: its own configuration, who is signed in, what it was told. */
function device(api, { kind = 'person', local = null, editing = false } = {}) {
  const dev = { config: local, adopted: [], toasts: [], kind, editing };
  dev.sync = createConfigSync({
    fetch: api.fetch,
    canWrite: () => dev.kind === 'person',
    editing: () => dev.editing,
    hasLocal: () => Boolean(local),
    current: () => dev.config,
    adopt: (config) => { dev.config = config; dev.adopted.push(config); },
    toast: (key) => dev.toasts.push(key),
  });
  return dev;
}

test('the first person to sign in brings this browser\'s configuration along, once', async () => {
  const api = backend();
  const phone = device(api, { local: { version: 1, label: 'mine' } });
  await phone.sync.pull();
  assert.deepEqual(api.server.config, { version: 1, label: 'mine' });
  await phone.sync.pull();
  assert.equal(api.server.puts, 1);
});

test('a fresh tablet takes the stored configuration and never writes', async () => {
  const api = backend({ version: 1, label: 'house' });
  const tablet = device(api, { kind: 'device', local: { version: 1, label: 'stale' } });
  await tablet.sync.pull();
  assert.deepEqual(tablet.config, { version: 1, label: 'house' });
  tablet.config = { version: 1, label: 'changed on the tablet' };
  await tablet.sync.push();
  assert.equal(api.server.puts, 0);
  assert.deepEqual(api.server.config, { version: 1, label: 'house' });
});

test('a save on one device reaches the other at its next check; an unchanged revision is not applied again', async () => {
  const api = backend({ version: 1, label: 'v1' });
  const phone = device(api);
  const tablet = device(api, { kind: 'device' });
  await phone.sync.pull();
  await tablet.sync.pull();
  phone.config = { version: 1, label: 'v2' };
  await phone.sync.push();
  await tablet.sync.pull();
  assert.deepEqual(tablet.config, { version: 1, label: 'v2' });
  const seen = tablet.adopted.length;
  await tablet.sync.pull();
  assert.equal(tablet.adopted.length, seen);
});

test('a stale save is refused, the newer configuration shown and the user told', async () => {
  const api = backend({ version: 1, label: 'v1' });
  const phone = device(api);
  const laptop = device(api);
  await phone.sync.pull();
  await laptop.sync.pull();
  phone.config = { version: 1, label: 'from the phone' };
  await phone.sync.push();
  laptop.config = { version: 1, label: 'from an old laptop view' };
  await laptop.sync.push();
  assert.deepEqual(api.server.config, { version: 1, label: 'from the phone' });
  assert.deepEqual(laptop.config, { version: 1, label: 'from the phone' });
  assert.deepEqual(laptop.toasts, ['toast.configNewer']);
});

test('saves are sent one at a time and the last edit wins', async () => {
  const api = backend({ version: 1, label: 'v1' });
  const phone = device(api);
  await phone.sync.pull();
  let release;
  api.server.delay = new Promise((done) => { release = done; });
  phone.config = { version: 1, label: 'first' };
  const first = phone.sync.push();
  phone.config = { version: 1, label: 'second' };
  phone.sync.push();
  phone.config = { version: 1, label: 'third' };
  phone.sync.push();
  release();
  api.server.delay = null;
  await first;
  assert.equal(api.server.puts, 2, 'the edits made while saving go out as one save');
  assert.deepEqual(api.server.config, { version: 1, label: 'third' });
  assert.deepEqual(phone.toasts, []);
});

test('nothing is swapped under an open editor; without sign-in nothing is sent', async () => {
  const api = backend({ version: 1, label: 'house' });
  const phone = device(api, { editing: true, local: { version: 1, label: 'editing' } });
  await phone.sync.pull();
  assert.deepEqual(phone.config, { version: 1, label: 'editing' });
  const offline = device({ fetch: async () => ({ ok: false, status: 401, json: async () => null }) }, { local: { version: 1 } });
  await offline.sync.pull();
  await offline.sync.push();
  assert.equal(offline.sync.on(), false);
});

test('a failed save says so and keeps the edit', async () => {
  const phone = device({
    fetch: async (url, opts = {}) => (opts.method ? Promise.reject(new Error('offline')) : { ok: true, status: 200, json: async () => ({ revision: 0, config: null }) }),
  });
  await phone.sync.pull();
  phone.config = { version: 1, label: 'kept' };
  await phone.sync.push();
  assert.deepEqual(phone.toasts, ['toast.configNotSaved']);
  assert.deepEqual(phone.config, { version: 1, label: 'kept' });
});

test('an edit counts as unsaved while it is on its way and after its save failed, until a save works or a newer configuration replaces it', async () => {
  const api = backend({ version: 1, label: 'house' });
  let broken = false;
  const phone = device({ fetch: (...args) => (broken ? Promise.reject(new Error('offline')) : api.fetch(...args)) });
  await phone.sync.pull();
  assert.equal(phone.sync.unsaved(), false);
  const save = async (label) => {
    phone.config = { version: 1, label };
    const sent = phone.sync.push();
    assert.equal(phone.sync.unsaved(), true, 'on its way');
    await sent;
  };
  await save('one');
  assert.equal(phone.sync.unsaved(), false);
  broken = true;
  await save('two');
  assert.equal(phone.sync.unsaved(), true, 'the save failed');
  broken = false;
  await save('three');
  assert.equal(phone.sync.unsaved(), false);
  broken = true;
  await save('four');
  broken = false;
  const other = device(api);
  await other.sync.pull();
  other.config = { version: 1, label: 'from another device' };
  await other.sync.push();
  await phone.sync.pull();
  assert.deepEqual(phone.config, { version: 1, label: 'from another device' });
  assert.equal(phone.sync.unsaved(), false, 'replaced by the newer one');
});

test('after a save, config() is what was saved, so a rebuild keeps the edit', async () => {
  const api = backend({ version: 1, label: 'before', calendar: { ids: [] } });
  const phone = device(api);
  await phone.sync.pull();
  phone.config = { version: 1, label: 'before', calendar: { ids: ['calendar.a'] } };
  await phone.sync.push();
  assert.deepEqual(phone.sync.config(), { version: 1, label: 'before', calendar: { ids: ['calendar.a'] } });
  phone.config.calendar.ids.push('calendar.b'); // an edit in place after the save is not a saved one
  assert.deepEqual(phone.sync.config().calendar.ids, ['calendar.a']);
  await phone.sync.pull();
  assert.deepEqual(phone.adopted.length, 1, 'its own save is not adopted again');
});

test('a refused save leaves config() as the backend holds it', async () => {
  const api = backend({ version: 1, label: 'house' });
  const phone = device(api);
  await phone.sync.pull();
  api.server.revision += 1;
  api.server.config = { version: 1, label: 'from the tablet' };
  phone.config = { version: 1, label: 'mine' };
  await phone.sync.push();
  assert.deepEqual(phone.sync.config(), { version: 1, label: 'from the tablet' });
});

test('an answer that left the backend before a save never undoes that save (owner: settings switched back)', async () => {
  const api = backend({ version: 1, label: 'v1' });
  const phone = device(api);
  await phone.sync.pull();
  let answer;
  api.server.slowGet = new Promise((resolve) => { answer = resolve; });
  const late = phone.sync.pull(); // a timer's check, still on its way
  api.server.slowGet = null;
  phone.config = { version: 1, label: 'v2' };
  await phone.sync.push();
  assert.equal(api.server.revision, 2);
  answer();
  await late;
  assert.deepEqual(phone.config, { version: 1, label: 'v2' });
  assert.equal(phone.adopted.length, 1, 'only the first check was applied');
  // The next check sees the saved revision and changes nothing; another device's save still arrives.
  await phone.sync.pull();
  assert.deepEqual(phone.config, { version: 1, label: 'v2' });
  const other = device(api);
  await other.sync.pull();
  other.config = { version: 1, label: 'v3' };
  await other.sync.push();
  await phone.sync.pull();
  assert.deepEqual(phone.config, { version: 1, label: 'v3' });
});

test('a check that answers while a save is still underway is ignored', async () => {
  const api = backend({ version: 1, label: 'v1' });
  const phone = device(api);
  await phone.sync.pull();
  let release;
  api.server.delay = new Promise((resolve) => { release = resolve; });
  phone.config = { version: 1, label: 'v2' };
  const saving = phone.sync.push();
  await phone.sync.pull(); // answers revision 1 while the save is held
  assert.deepEqual(phone.config, { version: 1, label: 'v2' });
  release();
  await saving;
  assert.deepEqual(api.server.config, { version: 1, label: 'v2' });
});

test('a tablet takes the full configuration when its household window opens, at the same revision', async () => {
  const api = backend({ version: 1, label: 'house', people: { hidden: ['person.x'] } });
  const held = api.fetch;
  let guest = true;
  // As the backend answers a tablet: without people while its window is closed.
  api.fetch = async (url, opts = {}) => {
    const res = await held(url, opts);
    if (opts.method || !guest) return res;
    const body = await res.json();
    const rest = Object.fromEntries(Object.entries(body.config).filter(([k]) => k !== 'people'));
    return { ok: true, status: 200, json: async () => ({ ...body, config: rest, view: 'guest' }) };
  };
  const tablet = device(api, { kind: 'device' });
  await tablet.sync.pull();
  assert.equal(tablet.config.people, undefined);
  guest = false;
  await tablet.sync.pull();
  assert.deepEqual(tablet.config.people, { hidden: ['person.x'] }, 'same revision, other view: taken');
  guest = true;
  await tablet.sync.pull();
  assert.equal(tablet.config.people, undefined, 'and dropped again when it closes');
});

test('a rebuild while a save is on its way, or after it failed, keeps the newest edit', async () => {
  const api = backend({ version: 1, floors: ['ground'] });
  let broken = false;
  const phone = device({ fetch: (...args) => (broken ? Promise.reject(new Error('offline')) : api.fetch(...args)) });
  await phone.sync.pull();
  const rebuild = () => { phone.config = JSON.parse(JSON.stringify(phone.sync.config())); }; // main.js, when every state comes in again
  const add = (floor) => { phone.config = { version: 1, floors: [...phone.config.floors, floor] }; return phone.sync.push(); };
  const waits = []; // each save is answered when the test says so
  const slow = () => { api.server.delay = new Promise((done) => { waits.push(done); }); };
  slow();
  const first = add('first');
  rebuild();
  assert.deepEqual(phone.config.floors, ['ground', 'first'], 'during the first save');
  add('second');
  rebuild();
  assert.deepEqual(phone.config.floors, ['ground', 'first', 'second'], 'queued behind the first save');
  slow();
  waits[0]();
  while (api.server.puts < 2) await new Promise((done) => { setImmediate(done); });
  rebuild();
  assert.deepEqual(phone.config.floors, ['ground', 'first', 'second'], 'the first save done, the second on its way');
  waits[1]();
  await first;
  rebuild();
  assert.deepEqual(phone.config.floors, ['ground', 'first', 'second']);
  assert.deepEqual(api.server.config.floors, ['ground', 'first', 'second']);
  api.server.delay = null;
  broken = true;
  await add('third');
  rebuild();
  assert.deepEqual(phone.config.floors, ['ground', 'first', 'second', 'third'], 'the save failed, the edit stays');
  broken = false;
  await add('fourth');
  assert.deepEqual(api.server.config.floors, ['ground', 'first', 'second', 'third', 'fourth'], 'and goes along with the next save');
});

test('an earlier version that was put back is taken over, and the next save follows it', async () => {
  const api = backend({ version: 1, label: 'now' });
  const dev = device(api);
  await dev.sync.pull();
  assert.equal(dev.sync.revision(), 1);
  // As the backend answers POST /api/config/history.
  api.server.revision = 2;
  api.server.config = { version: 1, label: 'before' };
  dev.sync.take({ revision: 2, config: { version: 1, label: 'before' } });
  assert.deepEqual([dev.config.label, dev.sync.revision(), dev.sync.config().label], ['before', 2, 'before']);
  dev.config = { version: 1, label: 'after' };
  await dev.sync.push();
  assert.deepEqual([api.server.revision, api.server.config.label, dev.toasts.length], [3, 'after', 0]);
});
