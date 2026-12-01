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
