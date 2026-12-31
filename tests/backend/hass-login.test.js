// Signing in with a Home Assistant account (AUTH_MODE=hass) against a stand-in
// that answers as Home Assistant 2026.12.3 does: its token, revoke and
// WebSocket answers were copied from a real one, also its counting of failed
// logins and the ban that follows. docs/testing.md says how to test the real one.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authSettings, createAuth, redirectOf } from '../../app/backend/auth.js';
import { createHassLogin } from '../../app/backend/hass-login.js';
import { createDevices, jsonFile } from '../../app/backend/devices.js';
import { createSessions } from '../../app/backend/sessions.js';
import { createHandler } from '../../app/backend/app.js';

const OWN = 'the-dashboards-own-token';
const BAN_AFTER = 4;
const publicUrl = new URL('http://dashboard.test');
const hex = () => randomBytes(32).toString('hex');

const house = { users: new Map(), codes: new Map(), refresh: new Map(), access: new Map(), failed: 0, banned: false, answer: null, mute: false, open: 0, most: 0 };
let haServer;
let base;

function tokenEndpoint(form) {
  const refuse = (status, error) => {
    house.failed += 1;
    house.banned = house.failed >= BAN_AFTER;
    return [status, { error }];
  };
  if (form.get('client_id') !== 'http://dashboard.test/') return refuse(400, 'invalid_request');
  let user;
  let refresh = form.get('refresh_token');
  if (form.get('grant_type') === 'authorization_code') {
    const entry = house.codes.get(form.get('code'));
    house.codes.delete(form.get('code'));
    if (!entry) return refuse(400, 'invalid_request');
    if (createHash('sha256').update(form.get('code_verifier') || '').digest('base64url') !== entry.challenge) return refuse(400, 'invalid_grant');
    user = entry.user;
  } else user = house.refresh.get(refresh);
  if (!user) return refuse(400, 'invalid_grant');
  if (!house.users.get(user).active) return refuse(403, 'access_denied');
  const access = hex();
  house.access.set(access, user);
  const answer = { access_token: access, token_type: 'Bearer', expires_in: 1800 };
  if (form.get('grant_type') === 'refresh_token') return [200, answer];
  refresh = hex();
  house.refresh.set(refresh, user);
  return [200, { ...answer, refresh_token: refresh, ha_auth_provider: 'homeassistant' }];
}

function haHandler(req, res) {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    if (house.mute) return undefined;
    const send = (status, value, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    };
    if (house.banned) return send(403, '403: Forbidden', 'text/plain');
    if (house.answer) return send(...house.answer);
    const form = new URLSearchParams(body);
    if (req.url === '/auth/token') {
      house.open += 1;
      house.most = Math.max(house.most, house.open);
      // Not at once, as over a network: requests that do not wait for each other then overlap.
      return setTimeout(() => { house.open -= 1; send(...tokenEndpoint(form)); }, 3);
    }
    if (req.url === '/auth/revoke') {
      house.refresh.delete(form.get('token'));
      return send(200, '', 'text/plain');
    }
    return send(404, '404: Not Found', 'text/plain');
  });
}

/** Home Assistant's WebSocket: auth_required, auth, auth_ok or auth_invalid, and auth/current_user. */
class FakeSocket extends EventTarget {
  constructor(url) {
    super();
    assert.equal(url, 'ws://home.test/api/websocket');
    this.say({ type: 'auth_required' });
  }

  say(msg) {
    setImmediate(() => this.dispatchEvent(house.banned ? new Event('error') : new MessageEvent('message', { data: JSON.stringify(msg) })));
  }

  send(text) {
    const msg = JSON.parse(text);
    if (msg.type === 'auth') {
      this.user = msg.access_token === OWN ? 'dashboard' : house.access.get(msg.access_token);
      if (this.user) house.failed = 0;
      return this.say({ type: this.user ? 'auth_ok' : 'auth_invalid' });
    }
    assert.equal(msg.type, 'auth/current_user');
    const user = house.users.get(this.user);
    return this.say({ id: msg.id, type: 'result', success: true, result: { id: user.id, name: user.name, is_admin: false } });
  }

  close() {}
}

const site = mkdtempSync(join(tmpdir(), 'hhd-hass-'));
const file = join(site, 'data', 'sessions.json');
const warnings = [];
let clock = Date.now();
let auth;
let server;
let port;

const make = (timeoutMs = 2_000) => createAuth({
  publicUrl, insecure: true, now: () => clock, log: { warn: (m) => warnings.push(m), info() {} }, secret: OWN,
  devices: createDevices({ store: jsonFile(join(site, 'data', 'devices.json')), now: () => clock }),
  sessions: createSessions({ store: jsonFile(file), now: () => clock }),
  provider: createHassLogin({
    base, url: 'ws://home.test/api/websocket', token: () => OWN, loginUrl: new URL('https://home.test'), publicUrl, redirectUri: redirectOf(publicUrl), timeoutMs, WebSocketImpl: FakeSocket,
  }),
});

before(async () => {
  haServer = createServer(haHandler);
  await new Promise((done) => haServer.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${haServer.address().port}/`;
  for (const page of ['index', 'welcome', 'pair']) writeFileSync(join(site, `${page}.html`), '<!doctype html><title>t</title>');
  auth = make();
  server = createServer((req, res) => createHandler({ mode: 'demo', root: site, auth })(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
});
after(() => {
  server.close();
  haServer.closeAllConnections();
  haServer.close();
  rmSync(site, { recursive: true, force: true });
});
beforeEach(() => {
  Object.assign(house, { failed: 0, banned: false, answer: null, mute: false });
  house.users = new Map([['anna', { id: 'id-anna', name: 'Test Anna', active: true }], ['bob', { id: 'id-bob', name: 'Test Bob', active: true }]]);
  clock = Date.now();
  warnings.length = 0;
});

function call(path, { method = 'GET', cookie = '', headers = {} } = {}) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { cookie, ...headers } }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}
const cookieOf = (res, name) => (res.headers['set-cookie'] || []).find((c) => c.startsWith(`${name}=`)).split(';')[0];

async function begin() {
  const res = await call('/auth/login');
  const query = new URL(res.headers.location).searchParams;
  return { res, query, cookie: cookieOf(res, 'hhd_login') };
}
/** What Home Assistant's login page does once the password is right: a code, bound to the challenge it was given. */
function pageGivesCode(query, user) {
  const code = randomBytes(16).toString('hex');
  house.codes.set(code, { user, challenge: query.get('code_challenge') });
  return code;
}
async function signIn(user) {
  const { query, cookie } = await begin();
  const res = await call(`/auth/callback?code=${pageGivesCode(query, user)}&state=${query.get('state')}`, { cookie });
  return { res, session: res.status === 303 ? cookieOf(res, 'hhd_session') : null };
}
const me = async (cookie) => {
  const res = await call('/api/me', { cookie });
  return res.status === 200 ? JSON.parse(res.body) : res.status;
};

test('the browser is sent to Home Assistant itself, with PKCE and the way back', async () => {
  const { res, query } = await begin();
  assert.equal(res.status, 302);
  assert.match(res.headers.location, /^https:\/\/home\.test\/auth\/authorize\?/);
  assert.equal(query.get('client_id'), 'http://dashboard.test/');
  assert.equal(query.get('redirect_uri'), 'http://dashboard.test/auth/callback');
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.ok(query.get('code_challenge').length === 43 && query.get('state').length >= 40);
});

test('a person signs in; the browser and the disk never hold a token of Home Assistant', async () => {
  const { res, session } = await signIn('anna');
  assert.equal(res.headers.location, '/');
  const who = await me(session);
  assert.deepEqual([who.via, who.kind, who.name], ['hass', 'person', 'Test Anna']);
  assert.equal(JSON.parse((await call('/api/info', { cookie: session })).body).auth, 'hass');
  const seen = `${JSON.stringify(res.headers)}${JSON.stringify(who)}${readFileSync(file, 'utf8')}${warnings.join()}`;
  for (const token of [...house.refresh.keys(), ...house.access.keys(), OWN]) assert.ok(!seen.includes(token));
  assert.match(readFileSync(file, 'utf8'), /"sub":"hass:id-anna"/);
});

test('a made-up code, another sign-in\'s code or none at all is refused', async () => {
  const one = await begin();
  const two = await begin();
  const code = pageGivesCode(one.query, 'anna');
  assert.equal((await call(`/auth/callback?code=${code}&state=${two.query.get('state')}`, { cookie: two.cookie })).status, 400);
  for (const query of ['code=made-up&', `code=${'x'.repeat(600)}&`, 'error=access_denied&', '']) {
    const { cookie, query: q } = await begin();
    const res = await call(`/auth/callback?${query}state=${q.get('state')}`, { cookie });
    assert.equal(res.status, 400);
    assert.ok(!cookieOf({ headers: { 'set-cookie': [...(res.headers['set-cookie'] || []), 'hhd_session=;'] } }, 'hhd_session').slice(12));
  }
});

test('a good code comes in only with the state this browser was given', async () => {
  const mine = await begin();
  const other = await begin();
  for (const state of [`&state=${other.query.get('state')}`, '&state=', '']) {
    const res = await call(`/auth/callback?code=${pageGivesCode(mine.query, 'anna')}${state}`, { cookie: mine.cookie });
    assert.equal(res.status, 400, state || 'none');
  }
  assert.equal((await call(`/auth/callback?code=${pageGivesCode(mine.query, 'anna')}&state=${mine.query.get('state')}`, { cookie: mine.cookie })).status, 303);
});

test('any number of wrong codes, also at once, does not get the dashboard banned at Home Assistant', async () => {
  const tries = await Promise.all(Array.from({ length: BAN_AFTER * 3 }, async () => {
    const { query, cookie } = await begin();
    return call(`/auth/callback?code=made-up&state=${query.get('state')}`, { cookie });
  }));
  assert.ok(tries.every((res) => res.status === 400));
  assert.equal(house.banned, false);
  assert.equal(house.most, 1); // two refused at once would count twice before a login of its own
  assert.ok((await signIn('anna')).session);
});

test('identity check: an inactive, removed or revoked account is signed out, the others stay', async () => {
  const anna = (await signIn('anna')).session;
  const bob = (await signIn('bob')).session;
  const counts = await auth.recheck();
  assert.ok(counts.checked >= 2 && counts.ended === 0);
  house.users.get('anna').active = false;
  await auth.recheck();
  assert.equal(await me(anna), 401);
  assert.equal((await me(bob)).name, 'Test Bob');
  for (const [token, user] of house.refresh) if (user === 'bob') house.refresh.delete(token);
  await auth.recheck();
  assert.equal(await me(bob), 401);
});

test('identity check: Home Assistant away, starting, banning or behind a broken proxy signs nobody out', async () => {
  const { session } = await signIn('anna');
  const answers = [[503, 'Service Unavailable', 'text/plain'], [502, '<html>', 'text/html'], [404, '404: Not Found', 'text/plain'], [403, '403: Forbidden', 'text/plain'], [200, 'hello', 'text/html'], [200, {}], [500, { error: 'server_error' }]];
  for (const answer of answers) {
    house.answer = answer;
    const counts = await auth.recheck();
    assert.deepEqual([counts.ended, counts.unreachable], [0, counts.checked], JSON.stringify(answer));
  }
  house.answer = answers[0];
  const { query, cookie } = await begin();
  assert.equal((await call(`/auth/callback?code=any&state=${query.get('state')}`, { cookie })).status, 503);
  house.answer = null;
  assert.equal((await auth.recheck()).unreachable, 0);
  assert.equal((await me(session)).name, 'Test Anna');
});

test('a Home Assistant that hangs does not hold the identity check', { timeout: 10_000 }, async () => {
  const { session } = await signIn('anna');
  const slow = make(150);
  house.mute = true;
  const counts = await slow.recheck();
  assert.deepEqual([counts.ended, counts.unreachable], [0, counts.checked]);
  house.mute = false;
  assert.equal((await me(session)).name, 'Test Anna');
});

test('signing out gives the token back, everywhere all of them; another person keeps theirs', async () => {
  house.refresh.clear(); // what earlier tests left
  const bob = (await signIn('bob')).session;
  const first = (await signIn('anna')).session;
  const second = (await signIn('anna')).session;
  const held = (user) => [...house.refresh.values()].filter((u) => u === user).length;
  const settle = async (want) => { for (let i = 0; i < 100 && held('anna') !== want; i += 1) await new Promise((done) => setTimeout(done, 10)); };
  const [annas, bobs] = [held('anna'), held('bob')];
  assert.equal((await call('/auth/logout', { method: 'POST', cookie: second })).status, 204);
  await settle(annas - 1);
  assert.equal(held('anna'), annas - 1);
  assert.equal((await me(first)).name, 'Test Anna');
  await signIn('anna'); // on another phone
  assert.equal((await call('/auth/logout-everywhere', { method: 'POST', cookie: first })).status, 204);
  await settle(0);
  assert.equal(held('anna'), 0);
  assert.equal(held('bob'), bobs);
  assert.equal(await me(first), 401);
  assert.equal((await me(bob)).name, 'Test Bob');
});

test('a sign-in that ends without an answer about who it was leaves no token behind', async () => {
  const before = house.refresh.size;
  house.users.get('anna').id = undefined;
  assert.equal((await signIn('anna')).res.status, 503);
  assert.equal(house.refresh.size, before);
});

test('after a change of the setting nobody stays signed in the other way', async () => {
  const store = jsonFile(join(site, 'data', 'switch.json'));
  const devices = createDevices({ store: jsonFile(join(site, 'data', 'devices.json')) });
  const sessions = createSessions({ store });
  sessions.add('hass:id-anna', 'Test Anna', 'x');
  sessions.add('user-1', 'Test Person');
  createAuth({ publicUrl, devices, sessions, issuer: new URL('https://id.test'), clientId: 'c', clientSecret: 's' });
  assert.deepEqual(sessions.forCheck().map((s) => s.sub), ['user-1']);
  createAuth({ publicUrl, devices, sessions, secret: OWN, provider: createHassLogin({ base, url: 'ws://home.test/api/websocket', token: () => OWN, loginUrl: publicUrl, publicUrl, redirectUri: redirectOf(publicUrl), timeoutMs: 100 }) });
  assert.equal(sessions.count(), 0);
});

test('settings: both addresses, https for the dashboard, not next to an identity provider', () => {
  const good = { AUTH_MODE: 'hass', HASS_PUBLIC_URL: 'https://home.test', PUBLIC_URL: 'https://dashboard.test' };
  assert.equal(authSettings(good).loginUrl.href, 'https://home.test/');
  assert.equal(authSettings({ ...good, HASS_PUBLIC_URL: 'http://home.test:8123' }).loginUrl.href, 'http://home.test:8123/');
  assert.throws(() => authSettings({ AUTH_MODE: 'hass' }), /needs HASS_PUBLIC_URL, PUBLIC_URL/);
  assert.throws(() => authSettings({ ...good, PUBLIC_URL: 'http://dashboard.test' }), /PUBLIC_URL must use https/);
  assert.throws(() => authSettings({ ...good, HASS_PUBLIC_URL: 'home' }), /must be an address/);
  assert.throws(() => authSettings({ ...good, HASS_PUBLIC_URL: 'javascript:alert(1)' }), /must use https or http/);
  assert.throws(() => authSettings({ ...good, HASS_PUBLIC_URL: 'https://home.test/lovelace' }), /without a path/);
  assert.throws(() => authSettings({ ...good, OIDC_ISSUER: 'https://id.test' }), /does not go with OIDC_/);
});
