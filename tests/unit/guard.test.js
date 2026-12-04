import test from 'node:test';
import assert from 'node:assert/strict';
import { mustWipe, WIPE_AFTER_MS } from '../../app/frontend/js/guard.js';
import { render } from './helpers.js';

const NOW = Date.parse('2026-12-04T12:00:00Z');

test('a paired device wipes itself after 3 days without contact, never a browser that is not paired', () => {
  assert.equal(WIPE_AFTER_MS, 3 * 24 * 3600 * 1000);
  assert.equal(mustWipe(true, NOW - WIPE_AFTER_MS + 60_000, NOW), false, 'seen just under 3 days ago');
  assert.equal(mustWipe(true, NOW - WIPE_AFTER_MS, NOW), true, 'exactly 3 days');
  assert.equal(mustWipe(true, NOW - 30 * 24 * 3600 * 1000, NOW), true);
  for (const odd of [null, undefined, 'x', NaN, NOW + 60_000]) assert.equal(mustWipe(true, odd, NOW), true, `paired with contact ${odd}: wipe`);
  for (const paired of [false, null, undefined, 'true', 1]) assert.equal(mustWipe(paired, 0, NOW), false, `not paired (${paired}): keep`);
});

test('a person can sign every device out at once, with a second tap; a device cannot', () => {
  const devices = [{ id: 'd1', name: 'Tablet', lastSeen: NOW }, { id: 'd2', name: 'Kitchen', lastSeen: NOW }];
  const person = render({ state: { settings: true, me: { signedIn: true, kind: 'person', name: 'P' }, devices } });
  assert.match(person, /data-action="devices-revoke-all"/);
  assert.match(person, /Remove all devices/);
  const armed = render({ state: { settings: true, me: { signedIn: true, kind: 'person', name: 'P' }, devices, confirm: 'devices-all' } });
  assert.match(armed, /Tap again to remove all devices/);
  const none = render({ state: { settings: true, me: { signedIn: true, kind: 'person', name: 'P' }, devices: [] } });
  assert.ok(!none.includes('devices-revoke-all'), 'nothing to remove: no button');
  const device = render({ state: { settings: true, me: { signedIn: true, kind: 'device', name: 'Tablet' }, devices } });
  assert.ok(!device.includes('devices-revoke-all'));
});
