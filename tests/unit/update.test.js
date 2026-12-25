import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildId, buildIn, createUpdate, unused, UNUSED_MS, EDITING_MS, TRIES_MAX } from '../../app/frontend/js/update.js';
import { BUILD } from '../../app/frontend/js/build-info.js';
import { fromEnv, moduleSource } from '../../scripts/build-info.mjs';

const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const file = (version, commit) => moduleSource({ ...BUILD, version, commit });
const OLD = { version: '1.0.0', commit: 'aaaaaaaaaaaa' };

/** A screen that runs OLD; `served` is the text of build-info.js, or an answer of its own. */
function screen({ served, free = () => true, storage = {} }) {
  const seen = { reloads: 0, asked: 0 };
  const state = { served, free };
  const check = createUpdate({
    build: OLD,
    fetch: async (url, opts) => {
      seen.asked += 1;
      assert.equal(url, '/js/build-info.js');
      assert.equal(opts.cache, 'no-store', 'never from the browser cache');
      const answer = typeof state.served === 'function' ? state.served() : state.served;
      return typeof answer === 'string' ? { ok: true, text: async () => answer } : answer;
    },
    free: () => state.free(),
    store: storage.store || { read: () => storage.note || null, write: (note) => { storage.note = note; return true; } },
    reload: () => { seen.reloads += 1; },
  });
  return { check, seen, state, storage };
}

test('the build is read from the file as the image build writes it, and from the committed one', () => {
  const info = fromEnv({ GIT_SHA: '0123456789abcdef0123456789abcdef01234567', GIT_TAG: 'v9.8.7', BUILD_CHANNEL: 'stable' }, '9.8.7');
  assert.equal(buildIn(moduleSource(info)), buildId(info));
  assert.match(buildId(info), /^9\.8\.7 0123456/);
  assert.equal(buildIn(source('app/frontend/js/build-info.js')), buildId(BUILD));
  for (const odd of ['', '<!doctype html><title>Sign in</title>', '{"version":1}', 'export const BUILD = {};', null, undefined]) assert.equal(buildIn(odd), null);
});

test('an unused screen reloads for another build, newer or older, and stays for its own', async () => {
  for (const [version, commit, reloads] of [['1.0.1', 'bbbbbbbbbbbb', 1], ['0.9.0', 'cccccccccccc', 1], ['1.0.0', 'dddddddddddd', 1], ['1.0.0', 'aaaaaaaaaaaa', 0]]) {
    const { check, seen } = screen({ served: file(version, commit) });
    assert.equal(await check(), reloads === 1);
    assert.equal(seen.reloads, reloads, `${version} ${commit}`);
  }
});

test('no answer, an error or a sign-in page is no new build', async () => {
  const answers = [() => { throw new Error('offline'); }, { ok: false, text: async () => file('2.0.0', 'bbbbbbbbbbbb') }, '<!doctype html>', { ok: true, text: async () => { throw new Error('cut off'); } }];
  for (const served of answers) {
    const { check, seen } = screen({ served });
    assert.equal(await check(), false);
    assert.equal(seen.reloads, 0);
  }
});

test('a screen in use is left alone, also when it is touched while the answer is on its way', async () => {
  const busy = screen({ served: file('1.0.1', 'bbbbbbbbbbbb'), free: () => false });
  assert.equal(await busy.check(), false);
  assert.equal(busy.seen.asked, 0, 'it does not even ask');
  const touched = screen({ served: '' });
  touched.state.served = () => { touched.state.free = () => false; return file('1.0.1', 'bbbbbbbbbbbb'); };
  assert.equal(await touched.check(), false);
  assert.equal(touched.seen.reloads, 0);
  touched.state.free = () => true;
  touched.state.served = file('1.0.1', 'bbbbbbbbbbbb');
  assert.equal(await touched.check(), true, 'and follows later');
});

test('a reload that brings the old files back is tried a few times, not for ever; the next release starts again', async () => {
  const storage = {};
  let reloads = 0;
  for (let i = 0; i < TRIES_MAX + 4; i += 1) { // every round is the same old page again, as after a reload
    const page = screen({ served: file('1.0.1', 'bbbbbbbbbbbb'), storage });
    await page.check();
    reloads += page.seen.reloads;
  }
  assert.equal(reloads, TRIES_MAX);
  const next = screen({ served: file('1.0.2', 'cccccccccccc'), storage });
  assert.equal(await next.check(), true);
  assert.deepEqual(storage.note, { build: '1.0.2 cccccccccccc', tries: 1 });
});

test('without a place to count the reloads there are none; a damaged note counts as no note', async () => {
  const blocked = screen({ served: file('1.0.1', 'bbbbbbbbbbbb'), storage: { store: { read: () => null, write: () => false } } });
  assert.equal(await blocked.check(), false);
  assert.equal(blocked.seen.reloads, 0);
  for (const note of [{}, 'x', { build: '1.0.1 bbbbbbbbbbbb', tries: 'x' }, 7]) {
    assert.equal(await screen({ served: file('1.0.1', 'bbbbbbbbbbbb'), storage: { note } }).check(), true);
  }
});

test('unused means: untouched for a while, longer with an editor open, nothing unsaved, and locked where there is a lock', () => {
  const now = 1_800_000_000_000;
  const at = (ago, more = {}) => unused({ now, usedAt: now - ago, editing: false, unlocked: false, unsaved: false, busy: false, ...more });
  assert.equal(at(UNUSED_MS - 1), false);
  assert.equal(at(UNUSED_MS), true);
  assert.ok(EDITING_MS > UNUSED_MS);
  assert.equal(at(EDITING_MS - 1, { editing: true }), false);
  assert.equal(at(EDITING_MS, { editing: true }), true);
  for (const reason of ['unlocked', 'unsaved', 'busy']) assert.equal(at(24 * 3600_000, { [reason]: true }), false, reason);
});

test('a live page runs the check, the demo does not', () => {
  const main = source('app/frontend/js/main.js');
  assert.equal(main.split('setInterval(followRelease, CHECK_MS)').length, 2);
  assert.ok(main.indexOf("info.mode !== 'live') return boot()") < main.indexOf('setInterval(followRelease'));
});
