import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAccess, SIGNIN_MODES } from '../../app/frontend/js/onboard.js';
import { render } from './helpers.js';

test('settings show who is signed in, with a way to sign out, only when the backend says so', () => {
  const html = render({ state: { settings: true, me: { signedIn: true, name: 'Person <b>' } } });
  assert.ok(html.includes('data-action="sign-out"'));
  assert.ok(html.includes('Person &lt;b&gt;'), 'the name is escaped');
  assert.ok(!render({ state: { settings: true } }).includes('sign-out'), 'no backend sign-in: no sign-out');
});

test('a live backend shows its real Home Assistant connection, with nothing to press', () => {
  const live = render({ state: { settings: true, ha: { state: 'connected', areas: 7, entities: 120, loaded: true } } });
  assert.ok(live.includes('Connected: 7 areas and 120 entities'));
  assert.ok(!live.includes('data-action="access-connect"'), 'no connect button for a server-side connection');
  assert.ok(live.includes('Set up on the server'));
  const refused = render({ state: { settings: true, ha: { state: 'auth_failed', areas: 0, entities: 0, loaded: false } } });
  assert.ok(refused.includes('refused the token') && refused.includes('dot is-off'));
  assert.ok(render({ state: { settings: true } }).includes('data-action="access-connect"'), 'the demo keeps its design');
});

test('a paired tablet shows no way to change the household layout; a person does', () => {
  const tablet = render({ state: { settings: true, me: { signedIn: true, kind: 'device', name: 'Hall' } } });
  for (const action of ['edit-layout', 'plan-edit', 'rooms-edit', 'card-toggle', 'net-source', 'config-reset', 'room-config']) {
    assert.ok(!tablet.includes(`data-action="${action}"`), action);
  }
  assert.ok(tablet.includes('changed on a phone'), 'it says where to change it');
  assert.ok(tablet.includes('data-action="theme"'), 'its own settings stay');
  const person = render({ state: { settings: true, me: { signedIn: true, kind: 'person', name: 'A' } } });
  for (const action of ['edit-layout', 'plan-edit', 'rooms-edit']) assert.ok(person.includes(`data-action="${action}"`), action);
});

test('a signed-in person pairs a tablet and sees the paired devices; a tablet only sees that it is paired', () => {
  const devices = [{ id: 'd1', name: 'Hall <tablet>', created: 0, lastSeen: 0 }];
  const person = render({ state: { settings: true, me: { signedIn: true, kind: 'person', name: 'A' }, devices, pairForm: { code: 'ab', name: '' } } });
  assert.ok(person.includes('data-input="pair-code"') && person.includes('data-input="pair-name"'));
  assert.ok(person.includes('data-action="device-approve"'));
  assert.ok(person.includes('data-action="device-revoke" data-arg="d1"'));
  assert.ok(person.includes('Hall &lt;tablet&gt;'), 'device names are escaped');
  assert.ok(!person.includes('access-pair'), 'no demo pairing next to the real one');
  const tablet = render({ state: { settings: true, me: { signedIn: true, kind: 'device', name: 'Hall' }, devices: null, pairForm: { code: '', name: '' } } });
  assert.ok(!tablet.includes('device-approve') && !tablet.includes('device-revoke'), 'a tablet cannot pair or remove');
  assert.ok(tablet.includes('Hall'));
});

test('the identity provider is offered as OIDC; the old proxy choice becomes OIDC', () => {
  assert.deepEqual(SIGNIN_MODES, ['oidc', 'hass']);
  assert.equal(normalizeAccess({ signin: 'proxy' }).signin, 'oidc');
  assert.equal(normalizeAccess({ signin: 'hass' }).signin, 'hass');
  assert.equal(normalizeAccess({ signin: 'other' }).signin, 'oidc');
});

test('the connection says whether taps switch anything, by the answer of the backend', () => {
  const shown = (tablet) => render({ state: { settings: true, tablet, ha: { state: 'connected', areas: 7, entities: 120, loaded: true } } });
  assert.match(shown({ commands: 'on' }), /What you switch here switches in Home Assistant/);
  for (const commands of ['off', 'stopped']) assert.match(shown({ commands }), /Commands are off: the dashboard only reads/);
  for (const text of [shown(null), shown({ commands: 'on' })]) assert.doesNotMatch(text, /only reads|read-only/);
});

test('a live dashboard offers no choice of how to sign in: the server decides; the demo shows its design', () => {
  const live = { me: { signedIn: true, kind: 'person', name: 'A' }, ha: { state: 'connected', areas: 7, entities: 120, loaded: true } };
  const steps = { onboard: { step: 0, skipRooms: [], steps: ['signin'] } };
  for (const state of [{ settings: true }, steps]) {
    assert.ok(render({ state }).includes('data-action="access-signin"'), 'demo');
    const html = render({ state: { ...live, ...state } });
    assert.ok(!html.includes('data-action="access-signin"') && !html.includes('Home Assistant account'), 'live');
    assert.ok(html.includes('data-action="sign-out"'), 'who is signed in stays');
  }
});
