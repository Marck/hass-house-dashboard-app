import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessions } from '../../app/backend/sessions.js';
import { createDevices, jsonFile } from '../../app/backend/devices.js';

const dir = mkdtempSync(join(tmpdir(), 'hhd-sessions-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
let n = 0;
const fresh = (clock) => {
  const file = join(dir, `s${n += 1}.json`);
  return { file, sessions: createSessions({ store: jsonFile(file), now: () => clock.t }) };
};

test('use renews at most once an hour; a look without touch never renews', () => {
  const clock = { t: Date.now() };
  const { sessions } = fresh(clock);
  const { id, session } = sessions.add('sub-1', 'A');
  assert.equal(session.expires, clock.t + 7 * DAY);
  clock.t += 30 * 60 * 1000;
  assert.equal(sessions.check(id).touched, false, 'within the hour');
  clock.t += 2 * HOUR;
  assert.equal(sessions.check(id, false).touched, false, 'a stream only looks');
  const used = sessions.check(id);
  assert.equal(used.touched, true, 'the renewal waits for a request that can set the cookie');
  assert.equal(used.session.expires, clock.t + 7 * DAY);
});

test('the absolute limit is not extended by use', () => {
  const clock = { t: Date.now() };
  const { sessions } = fresh(clock);
  const { id, session } = sessions.add('sub-1', 'A');
  for (let day = 0; day < 29; day += 1) {
    clock.t += DAY;
    assert.ok(sessions.check(id), `in on day ${day + 1}`);
  }
  assert.ok(sessions.check(id).session.expires <= session.signedIn + 30 * DAY);
  clock.t = session.signedIn + 30 * DAY;
  assert.equal(sessions.check(id), null);
});

test('the file is private, holds no session id, and an unreadable file signs nobody in', () => {
  const clock = { t: Date.now() };
  const { file, sessions } = fresh(clock);
  const { id } = sessions.add('sub-1', 'A');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  writeFileSync(file, '{not json');
  const reloaded = createSessions({ store: jsonFile(file, { warn: () => {} }), now: () => clock.t });
  assert.equal(reloaded.check(id), null);
  assert.equal(reloaded.count(), 0);
  writeFileSync(file, JSON.stringify({ version: 1, sessions: [{ idHash: 1 }, null, 'x'] }));
  assert.equal(createSessions({ store: jsonFile(file), now: () => clock.t }).count(), 0, 'malformed entries are dropped');
});

test('sign out everywhere ends only that person', () => {
  const clock = { t: Date.now() };
  const { sessions } = fresh(clock);
  const a1 = sessions.add('sub-1', 'A').id;
  const a2 = sessions.add('sub-1', 'A').id;
  const b = sessions.add('sub-2', 'B').id;
  assert.equal(sessions.removeAll('sub-1'), 2);
  assert.equal(sessions.check(a1), null);
  assert.equal(sessions.check(a2), null);
  assert.ok(sessions.check(b));
  assert.equal(sessions.remove(b), true);
  assert.equal(sessions.remove(b), false);
});

test('a device: a stream only looks, so the next request still renews its cookie', () => {
  const clock = { t: Date.now() };
  const devices = createDevices({ store: jsonFile(join(dir, 'devices.json')), now: () => clock.t });
  const { token } = devices.add('Hall');
  clock.t += 2 * HOUR;
  assert.equal(devices.check(token, false).touched, false);
  assert.equal(devices.check(token).touched, true);
});
