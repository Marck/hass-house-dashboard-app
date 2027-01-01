import test from 'node:test';
import assert from 'node:assert/strict';
import { changedParts, createConfigHistory, KEEP } from '../../app/backend/config-history.js';

const MIN = 60_000;
const memory = (value = null) => ({ value, writes: 0, read() { return this.value; }, write(v) { this.value = JSON.parse(JSON.stringify(v)); this.writes += 1; } });

test('a burst of saves is one change: the settings of before it are kept once', () => {
  let at = 1_000 * MIN;
  const store = memory();
  const history = createConfigHistory({ store, now: () => at });
  history.keep({ revision: 0, config: null }); // the very first save replaces nothing
  assert.equal(store.writes, 0);
  at += 20 * MIN;
  for (let i = 1; i <= 5; i += 1) { history.keep({ revision: i, config: { version: 1, rooms: i } }); at += MIN; }
  assert.deepEqual(history.list({ version: 1, rooms: 6 }), [{ revision: 1, until: 1_020 * MIN, parts: ['rooms'] }]);
  at += 9 * MIN;
  history.keep({ revision: 6, config: { version: 1, rooms: 6 } });
  assert.deepEqual(history.list({}).map((v) => v.revision), [6, 1], 'ten minutes later is another change');
  history.keep({ revision: 7, config: { version: 1, rooms: 7 } }, { always: true });
  assert.deepEqual(history.list({}).map((v) => v.revision), [7, 6, 1], 'putting one back keeps what it replaces, whenever');
});

test('the last fifteen, also after a restart; a damaged entry is left out', () => {
  let at = 0;
  const store = memory();
  const history = createConfigHistory({ store, now: () => at });
  for (let i = 1; i <= KEEP + 4; i += 1) { at += 11 * MIN; history.keep({ revision: i, config: { version: 1, n: i } }); }
  assert.equal(history.list({}).length, KEEP);
  assert.equal(history.get(1), null);
  assert.deepEqual(createConfigHistory({ store }).get(KEEP + 4), { version: 1, n: KEEP + 4 });
  for (const value of ['x', { versions: 'x' }, { versions: [null, { revision: 'a' }, { revision: 1, until: 5 }, { revision: 2, until: 5, config: { version: 1 } }] }]) {
    assert.ok(createConfigHistory({ store: memory(value) }).list({}).length <= 1);
  }
});

test('which parts differ', () => {
  assert.deepEqual(changedParts({ a: 1, b: { c: [1] }, d: 1 }, { a: 1, b: { c: [2] }, e: 1 }), ['b', 'd', 'e']);
  assert.deepEqual(changedParts(null, undefined), []);
  assert.deepEqual(changedParts({ a: { x: 1, y: [2] } }, { a: { y: [2], x: 1 } }), [], 'the order of the fields is no change');
});
