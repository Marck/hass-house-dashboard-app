import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';

// A stand-in for the Home Assistant client: states loaded, no changes. The
// handler's stream limit is what is tested, not Home Assistant.
const ha = { states: () => ({ 'light.x': { s: 'on', a: {}, lc: 1 } }), onChange: () => () => {}, status: () => ({}), registry: () => null };

test('at most 20 live streams; the 21st is refused, a closed stream frees its slot, nothing leaks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'streams-'));
  const server = createServer(createHandler({ mode: 'live', root: dir, ha, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const open = () => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream' }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return done({ status: res.statusCode, req }); }
      res.once('data', () => done({ status: 200, req, res }));
    });
    req.end();
  });
  try {
    const first = await Promise.all(Array.from({ length: 20 }, open));
    assert.ok(first.every((s) => s.status === 200), 'twenty opened at once');
    const over = await Promise.all([open(), open()]);
    assert.deepEqual(over.map((s) => s.status), [503, 503], 'the limit holds under concurrent opens');
    first[0].req.destroy();
    let again;
    for (let i = 0; i < 50; i += 1) {
      again = await open();
      if (again.status === 200) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(again.status, 200, 'a closed stream frees its slot');
    first.slice(1).forEach((s) => s.req.destroy());
    again.req.destroy();
    let all;
    for (let i = 0; i < 50; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      all = await Promise.all(Array.from({ length: 20 }, open));
      if (all.every((s) => s.status === 200)) break;
      all.forEach((s) => s.req.destroy());
    }
    assert.ok(all.every((s) => s.status === 200), 'after closing everything, all 20 slots are free again');
    all.forEach((s) => s.req.destroy());
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with sign-in, one session or tablet holds at most 5 streams and cannot use up the others', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'streams-'));
  const callers = { a: { kind: 'person', name: 'A', sub: 'a', key: 'ka', signedIn: Date.now() }, t: { kind: 'device', name: 'T', id: 't1' } };
  const auth = { handle: async () => false, handleApi: async () => false, foreign: () => false, session: (req) => callers[req.headers['x-caller']] || null };
  const server = createServer(createHandler({ mode: 'live', root: dir, auth, ha, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const open = (who) => new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path: '/api/ha/stream', headers: { 'x-caller': who } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return done({ status: res.statusCode, req }); }
      res.once('data', () => done({ status: 200, req, res }));
    });
    req.end();
  });
  const opened = [];
  try {
    for (let i = 0; i < 5; i += 1) opened.push(await open('a'));
    assert.ok(opened.every((s) => s.status === 200));
    const over = await open('a');
    opened.push(over);
    assert.equal(over.status, 503, 'the sixth from one session is refused');
    const other = await open('t');
    opened.push(other);
    assert.equal(other.status, 200, 'another caller still gets one');
    opened[0].req.destroy();
    let again;
    for (let i = 0; i < 50; i += 1) {
      again = await open('a');
      if (again.status === 200) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    opened.push(again);
    assert.equal(again.status, 200, 'a closed stream frees its caller\'s slot');
  } finally {
    opened.forEach((s) => s.req.destroy());
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
