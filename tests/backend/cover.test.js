import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coverMark, createCovers, COVER_MAX_BYTES } from '../../app/backend/cover.js';
import { cleanState, createHa } from '../../app/backend/ha.js';
import { createHandler } from '../../app/backend/app.js';
import { createCommands } from '../../app/backend/commands.js';
import { jsonFile } from '../../app/backend/devices.js';
import { startFakeHa, TOKEN, DATA } from './fake-ha.js';

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
// The two kinds of address Home Assistant gives: one on the internet, and its own with the player's access token.
const OUTSIDE = 'https://covers.example.invalid/image/one';
const OWN = '/api/media_player_proxy/media_player.one?token=player-token-not-real&cache=0123456789abcdef';
const quiet = { info() {}, warn() {}, error() {} };

test('coverMark: another mark with another cover, and nothing in it of the address', () => {
  const mark = coverMark({ entity_picture: OUTSIDE });
  assert.match(mark, /^[\w-]{12}$/);
  assert.equal(coverMark({ entity_picture: OUTSIDE, media_title: 'Song' }), mark, 'the same cover keeps its mark');
  assert.notEqual(coverMark({ entity_picture: `${OUTSIDE}2` }), mark);
  for (const how of ['hex', 'base64', 'base64url']) assert.ok(!createHash('sha256').update(OUTSIDE).digest(how).startsWith(mark), 'not a plain hash: with that, anyone could look up the address');
  for (const none of [undefined, null, {}, { entity_picture: '' }, { entity_picture: null }, { entity_picture: 7 }]) assert.equal(coverMark(none), null, JSON.stringify(none));
  assert.equal(coverMark({ entity_picture: OUTSIDE, media_content_type: 'image' }), null, 'a photo shown on a TV');
});

test('cleanState: a player gets the mark of its cover, never the address', () => {
  const st = cleanState({ s: 'playing', a: { media_title: 'Song', entity_picture: OWN, entity_picture_local: OWN } }, 'media_player.one');
  assert.deepEqual(st.a, { media_title: 'Song', cover: coverMark({ entity_picture: OWN }) });
  assert.ok(!('cover' in cleanState({ s: 'off', a: { friendly_name: 'One' } }, 'media_player.one').a));
  for (const id of ['camera.one', 'light.one', 'person.one']) assert.ok(!('cover' in cleanState({ s: 'on', a: { entity_picture: OWN } }, id).a), id);
});

test('createCovers: from Home Assistant itself with the token, once for everyone who asks, until the next song', async () => {
  let now = 0;
  let mark = 'song-1';
  let answer = {};
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, redirect: init.redirect });
    const { status = 200, type = 'image/jpeg', body = JPG, during = () => {} } = answer;
    await new Promise((done) => setTimeout(done, 5));
    during();
    return new Response(body, { status, headers: { 'content-type': type } });
  };
  const covers = createCovers({ base: 'http://ha-backend.example.invalid:8123/', token: () => 'tok', mark: () => mark, fetchImpl, now: () => now });
  const [one, two] = await Promise.all([covers.get('media_player.one'), covers.get('media_player.one')]);
  assert.deepEqual([one.type, one.body, two], ['image/jpeg', JPG, one]);
  assert.match(one.etag, /^"[\w-]{27}"$/);
  assert.deepEqual(calls, [{ url: 'http://ha-backend.example.invalid:8123/api/media_player_proxy/media_player.one', auth: 'Bearer tok', redirect: 'error' }], 'two screens at once: asked once');
  await covers.get('media_player.one');
  assert.equal(calls.length, 1, 'kept while the song plays');
  mark = 'song-2';
  await covers.get('media_player.one');
  assert.equal(calls.length, 2, 'the next song');
  await covers.get('media_player.two');
  assert.equal(calls.length, 3, 'every player has its own');

  // The third song begins while the second's cover is still on its way.
  mark = 'song-3';
  answer = { during: () => { mark = 'song-4'; } };
  await covers.get('media_player.one');
  answer = {};
  mark = 'song-3';
  await covers.get('media_player.one');
  assert.equal(calls.length, 5, 'what came after the song had changed was not kept for it');

  for (const [i, bad] of [{ type: 'image/svg+xml' }, { type: 'text/html' }, { status: 404 }, { body: Buffer.alloc(COVER_MAX_BYTES + 1) }, { body: Buffer.alloc(0) }].entries()) {
    mark = `bad-${i}`;
    answer = bad;
    assert.equal(await covers.get('media_player.one'), null, JSON.stringify({ ...bad, body: undefined }));
  }
  const before = calls.length;
  answer = {};
  assert.equal(await covers.get('media_player.one'), null);
  assert.equal(calls.length, before, 'not asked again at once');
  now += 31_000;
  assert.ok(await covers.get('media_player.one'), 'a cover that did not come is asked for again after half a minute');

  const asked = calls.length;
  for (const id of ['camera.one', 'media_player.', 'media_player.a/../../states', 'media_player.One', 'media_player.one?x=1', '', null, undefined]) assert.equal(await covers.get(id), null, String(id));
  mark = null;
  assert.equal(await covers.get('media_player.one'), null, 'no cover now');
  assert.equal(calls.length, asked, 'nothing was fetched for these');
});

test('/api/ha/cover: for everyone who gets the state of the player, and for no one else', async () => {
  const seen = [];
  const row = (id, extra = {}) => ({ entity_id: id, area_id: null, device_id: null, name: id, disabled_by: null, hidden_by: null, ...extra });
  const data = { ...DATA, 'config/entity_registry/list': [...DATA['config/entity_registry/list'], row('media_player.one'), row('media_player.off'), row('media_player.photo'),
    row('media_player.hidden', { hidden_by: 'user' }), row('camera.porch', { device_id: 'porch' }), row('media_player.porch', { device_id: 'porch' })] };
  const playing = (a) => ({ s: 'playing', a: { media_title: 'Song', entity_picture: OUTSIDE, ...a }, lc: 1 });
  const states = {
    'media_player.one': playing(), 'media_player.off': { s: 'off', a: {}, lc: 1 }, 'media_player.photo': playing({ media_content_type: 'image' }),
    'media_player.hidden': playing(), 'media_player.porch': playing(), 'camera.porch': { s: 'idle', a: {}, lc: 1 },
  };
  const own = await startFakeHa({ data, states, http: (req, res) => {
    seen.push({ url: req.url, host: req.headers.host, auth: req.headers.authorization });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': JPG.length });
    res.end(JPG);
  } });
  const dir = mkdtempSync(join(tmpdir(), 'cover-'));
  const ha = createHa({ url: own.url, token: () => TOKEN, log: quiet });
  const covers = createCovers({ base: own.url.replace(/^ws/, 'http').replace(/api\/websocket$/, ''), token: () => TOKEN, mark: ha.playerCover });
  const callers = { person: { kind: 'person', name: 'P', sub: 'p' }, device: { kind: 'device', name: 'T', id: 'd1' } };
  const auth = { handle: async () => false, handleApi: async () => false, session: (req) => callers[req.headers['x-caller']] || null };
  const commands = createCommands({ ha, store: jsonFile(join(dir, 'commands.json')), enabled: false, devices: () => [{ id: 'd1' }], log: quiet });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha, covers, auth, commands, log: quiet }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  ha.start();
  const get = (path, caller, headers = {}) => new Promise((done) => request({ host: '127.0.0.1', port: server.address().port, path, headers: { 'x-caller': caller, ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => done({ status: res.statusCode, type: res.headers['content-type'], cache: res.headers['cache-control'], etag: res.headers.etag, body: Buffer.concat(chunks) }));
  }).end());
  const marks = async (caller) => Object.fromEntries(Object.entries(JSON.parse((await get('/api/ha/states', caller)).body)).filter(([, st]) => st.a.cover).map(([id, st]) => [id, st.a.cover]));
  const until = async (test) => { for (let i = 0; i < 200 && !test(); i += 1) await new Promise((r) => setTimeout(r, 10)); };
  try {
    await until(() => ha.states() && ha.registry());
    assert.deepEqual(Object.keys(await marks('person')).sort(), ['media_player.one', 'media_player.porch']);
    assert.deepEqual(Object.keys(await marks('device')), ['media_player.one'], 'the speaker of a camera is private, as the camera is');
    const one = await get(`/api/ha/cover/media_player.one?v=${(await marks('device'))['media_player.one']}`, 'device');
    assert.deepEqual([one.status, one.type, one.cache], [200, 'image/jpeg', 'private, no-cache'], 'revalidated on every use, never kept by a shared cache');
    assert.ok(one.body.equals(JPG));
    assert.deepEqual(seen, [{ url: '/api/media_player_proxy/media_player.one', host: new URL(own.url).host, auth: `Bearer ${TOKEN}` }], 'from Home Assistant itself, not from the address on the internet');
    const again = await get('/api/ha/cover/media_player.one', 'person', { 'If-None-Match': one.etag });
    assert.deepEqual([again.status, again.body.length], [304, 0], 'unchanged: without the picture');
    assert.equal((await get('/api/ha/cover/media_player.porch', 'person')).status, 200);
    const refused = ['media_player.off', 'media_player.photo', 'media_player.hidden', 'media_player.nope', 'camera.porch', 'light.lamp_one', '..%2Fapi%2Fstates'];
    for (const id of refused) assert.equal((await get(`/api/ha/cover/${id}`, 'person')).status, 404, id);
    for (const id of [...refused, 'media_player.porch']) assert.equal((await get(`/api/ha/cover/${id}`, 'device')).status, 404, `${id}: a paired device gets the same answer, also for one that is there`);
    assert.equal(seen.length, 2, 'nothing else was fetched');
    assert.equal((await get('/api/ha/cover/media_player.one', 'nobody', { 'If-None-Match': one.etag })).status, 401, 'a removed device cannot revalidate its cached copy');

    // The next song, when only its cover differs.
    const before = ha.playerCover('media_player.one');
    const sent = [];
    const stop = ha.onChange((batch) => sent.push(batch));
    own.pushStates({ c: { 'media_player.one': { '+': { a: { entity_picture: OWN } } } } });
    await until(() => sent.length);
    stop();
    const after = sent[0] && sent[0].set['media_player.one'].a.cover;
    assert.ok(after && after !== before && after === ha.playerCover('media_player.one'), 'the browser learns that the cover changed');
    assert.ok(!JSON.stringify(sent).includes('player-token-not-real'));
  } finally {
    ha.stop();
    server.close();
    await own.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
