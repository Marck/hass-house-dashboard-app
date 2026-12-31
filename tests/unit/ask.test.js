// Questions to the backend that need an answer (ask.js): what fails is asked again, what is refused is not.
import './helpers.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAsk } from '../../app/frontend/js/ask.js';
import { failures } from '../../app/frontend/js/attempt.js';

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** A backend that gives these answers in turn (a function throws or answers itself), and a clock moved by hand. */
function backend(...answers) {
  const paths = [];
  const waiting = [];
  const ask = createAsk({
    fetch: async (path) => {
      paths.push(path);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      return typeof next === 'function' ? next() : next;
    },
    later: (fn, ms) => { const timer = { fn, ms }; waiting.push(timer); return timer; },
    drop: (timer) => { const i = waiting.indexOf(timer); if (i >= 0) waiting.splice(i, 1); },
  });
  const next = async () => {
    const timer = waiting.shift();
    timer.fn();
    await new Promise((resolve) => { setImmediate(resolve); });
    return timer.ms;
  };
  return { ask, paths, waiting, next };
}
const gone = () => { throw new TypeError('Failed to fetch'); };
const cutOff = { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } };

test('no answer, a server error and an answer that cannot be read are asked again, each time later', async () => {
  const b = backend(gone, json(null, 502), cutOff, json(null, 503), json({}), json({ list: [1] }));
  const got = [];
  await b.ask('/api/x', (body) => {
    if (!Array.isArray(body.list)) return false; // an answer that cannot be used counts as none
    got.push(body);
    return true;
  });
  const waits = [];
  while (b.waiting.length) waits.push(await b.next());
  assert.deepEqual(waits, [5000, 10_000, 20_000, 40_000, 60_000]);
  assert.deepEqual(got, [{ list: [1] }]);
  assert.equal(b.paths.length, 6);
});

test('a refusal is an answer: it is not asked again', async () => {
  for (const status of [401, 403, 404, 429]) {
    const b = backend(json({ error: 'x' }, status));
    await b.ask('/api/x', () => assert.fail('nothing to take'));
    assert.equal(b.waiting.length, 0, String(status));
  }
});

test('one question per key: asking anew replaces the one that waits, and an older answer that comes late is left', async () => {
  const b = backend(gone);
  await b.ask('/api/week?1', () => true, 'week');
  assert.equal(b.waiting.length, 1);
  await b.ask('/api/week?2', () => true, 'week');
  assert.equal(b.waiting.length, 1, 'only the new one waits');
  await b.next();
  assert.deepEqual(b.paths, ['/api/week?1', '/api/week?2', '/api/week?2']);

  const slow = [];
  const got = [];
  const late = createAsk({ fetch: () => new Promise((resolve) => { slow.push(resolve); }), later: () => assert.fail('nothing failed'), drop: () => {} });
  const first = late('/api/week?1', (body) => got.push(body.week), 'week');
  const second = late('/api/week?2', (body) => got.push(body.week), 'week');
  slow[1](json({ week: 2 }));
  slow[0](json({ week: 1 }));
  await Promise.all([first, second]);
  assert.deepEqual(got, [2]);
});

test('an answer that breaks what takes it is noted and asked again; nothing is thrown', async (t) => {
  t.mock.method(console, 'error', () => {});
  const b = backend(json({ list: null }), json({ list: [] }));
  let taken = 0;
  await b.ask('/api/x', (body) => { body.list.forEach(() => {}); taken += 1; });
  assert.deepEqual([...failures.keys()], ['answer /api/x']);
  await b.next();
  assert.equal(taken, 1);
  assert.equal(b.waiting.length, 0);
  failures.clear();
});
