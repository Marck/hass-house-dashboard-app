// Outside review, 2026-12-26: a size limit has to hold while an answer arrives.
// Content-Length can be missing or lie, so the bytes are what counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readLimited } from '../../app/backend/limited.js';
import { createCameras, CAMERA_CACHE_MS, CAMERA_MAX_BYTES } from '../../app/backend/camera.js';
import { createAvatars, AVATAR_MAX_BYTES } from '../../app/backend/avatar.js';
import { createCalendars, CALENDAR_MAX_BYTES } from '../../app/backend/calendar.js';

const CHUNK = 100_000;
/** A far too large answer (12 MB), in chunks made only when they are asked for. `sent.bytes` is how much was. */
function huge(headers = {}) {
  const sent = { bytes: 0, cancelled: false };
  const body = new ReadableStream({
    pull(c) { if (sent.bytes >= 120 * CHUNK) return c.close(); sent.bytes += CHUNK; return c.enqueue(new Uint8Array(CHUNK)); },
    cancel() { sent.cancelled = true; },
  });
  return { sent, res: new Response(body, { headers }) };
}

test('a body is read up to the limit, and reading stops there', async () => {
  assert.deepEqual([...await readLimited(new Response(new Uint8Array([1, 2, 3])), 3)], [1, 2, 3], 'exactly the limit is fine');
  assert.equal(await readLimited(new Response(new Uint8Array(4)), 3), null);
  assert.equal((await readLimited(new Response(null), 3)).length, 0, 'no body');
  for (const [name, headers] of [['no Content-Length', {}], ['one that says less', { 'content-length': '10' }], ['one that is no number', { 'content-length': 'x' }]]) {
    const { sent, res } = huge(headers);
    assert.ok(await readLimited(res, 1_000_000) === null, name); // not equal(): its message would print the whole body
    assert.ok(sent.bytes <= 1_000_000 + 3 * CHUNK, `${name}: stopped after ${sent.bytes} bytes`);
    assert.ok(sent.cancelled, `${name}: the rest is refused`);
  }
  const { sent, res } = huge({ 'content-length': '2000000' });
  assert.ok(await readLimited(res, 1_000_000) === null, 'one that says more');
  assert.ok(sent.bytes <= CHUNK, 'not read at all');
});

test('camera images, pictures and calendars hold the limit, several at once too, and serve nothing of it', async () => {
  const all = [];
  const answer = (type) => async () => { const e = huge({ 'content-type': type }); all.push(e.sent); return e.res; };
  const at = { base: 'http://ha.invalid', token: () => 't' };
  const cams = createCameras({ ...at, fetchImpl: answer('image/jpeg') });
  assert.ok((await Promise.all(['one', 'two', 'three', 'one'].map((n) => cams.get(`camera.${n}`, 640)))).every((x) => x === null));
  assert.equal(all.length, 3);
  assert.ok(all.every((s) => s.cancelled && s.bytes <= CAMERA_MAX_BYTES + 3 * CHUNK));
  assert.ok(await createAvatars({ ...at, fetchImpl: answer('image/png') }).get('/local/a.png') === null);
  assert.ok(all[3].cancelled && all[3].bytes <= AVATAR_MAX_BYTES + 3 * CHUNK);
  const monday = new Date(2026, 11, 21);
  const week = await createCalendars({ ...at, fetchImpl: answer('application/json') }).week(['calendar.a'], monday, new Set(['calendar.a']));
  assert.deepEqual([week.events, week.unavailable], [[], ['calendar.a']]);
  assert.ok(all[4].cancelled && all[4].bytes <= CALENDAR_MAX_BYTES + 3 * CHUNK);
});

test('a camera image is dropped from memory once it is too old to serve', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fetchImpl = async () => new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/jpeg' } });
  const cams = createCameras({ base: 'http://ha.invalid', token: () => 't', fetchImpl });
  await cams.get('camera.one', 640);
  assert.equal(cams.held(), 1);
  t.mock.timers.tick(CAMERA_CACHE_MS);
  assert.equal(cams.held(), 0);
});
