import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { createHandler, STREAM_BEHIND_MAX } from '../../app/backend/app.js';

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

test('a browser that stops reading is let go instead of filling the memory; one that reads is not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'streams-'));
  const listeners = new Set();
  const busy = { ...ha, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
  const server = createServer(createHandler({ mode: 'live', root: dir, ha: busy, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  const asleep = connect(port, '127.0.0.1');
  asleep.on('error', () => {});
  asleep.write('GET /api/ha/stream HTTP/1.1\r\nHost: localhost\r\n\r\n');
  asleep.pause();
  let read = 0;
  const awake = request({ host: '127.0.0.1', port, path: '/api/ha/stream' }, (res) => res.on('data', (c) => { read += c.length; }));
  awake.on('error', () => {});
  awake.end();
  try {
    for (let i = 0; i < 100 && listeners.size < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(listeners.size, 2);
    const change = { set: { 'light.x': { s: 'on', a: { friendly_name: 'x'.repeat(500_000) }, lc: 1 } }, remove: [] };
    let sent = 0;
    // The system keeps some megabytes for a sleeping connection itself, so this takes more than the limit.
    for (; sent < 100 && listeners.size === 2; sent += 1) {
      listeners.forEach((fn) => fn(change));
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(listeners.size, 1, `let go after ${sent} changes`);
    assert.ok(sent * 500_000 > STREAM_BEHIND_MAX, 'not before the limit');
    const before = read;
    listeners.forEach((fn) => fn(change));
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(read >= before + 500_000, 'the one that reads goes on');
  } finally {
    asleep.destroy();
    awake.destroy();
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
