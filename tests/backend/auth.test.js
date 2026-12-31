import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHandler } from '../../app/backend/app.js';
import { authSettings, createAuth, normalizeCode, tokenSeal } from '../../app/backend/auth.js';
import { createDevices, jsonFile } from '../../app/backend/devices.js';
import { createSessions } from '../../app/backend/sessions.js';

// A fake identity provider: discovery, an authorization step the test drives
// by hand, and a token endpoint that checks the client secret and PKCE.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const SECRET = randomBytes(16).toString('hex'); // made per run, so no secret-shaped value is in the file
const idp = {
  codes: new Map(), nonceOverride: null, tokenCalls: 0, accessToken: randomBytes(16).toString('hex'),
  // Refresh tokens and the access tokens they gave, the person's groups, and switches for the identity check.
  refresh: new Map(), access: new Map(), groups: ['dashboard-users'], down: false, noRefresh: false,
  // The token endpoint answers this late (ms): a provider that hangs.
  stallMs: 0,
  // How userinfo answers a valid token: normally, with a WWW-Authenticate challenge, or for another person.
  userinfo: 'ok',
};
let idpServer;
let issuer;
const DAY = 24 * 3600 * 1000;

function jwt(claims) {
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: 'k1' });
  const body = b64(claims);
  return `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}

function idpHandler(req, res) {
  const url = new URL(req.url, issuer);
  const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (url.pathname === '/o/.well-known/openid-configuration') {
    return json(200, {
      issuer: issuer.href, authorization_endpoint: `${issuer.origin}/o/authorize`, token_endpoint: `${issuer.origin}/o/token`,
      jwks_uri: `${issuer.origin}/o/jwks`, response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'],
      userinfo_endpoint: `${issuer.origin}/o/userinfo`, revocation_endpoint: `${issuer.origin}/o/revoke`,
    });
  }
  if (url.pathname === '/o/revoke' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (idp.down || !String(req.headers.authorization || '').startsWith('Basic ')) return json(503, {});
      idp.refresh.delete(new URLSearchParams(body).get('token'));
      res.writeHead(200);
      return res.end();
    });
    return undefined;
  }
  if (url.pathname === '/o/token' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      if (idp.stallMs) await new Promise((r) => setTimeout(r, idp.stallMs));
      if (res.destroyed) return;
      idp.tokenCalls += 1;
      const form = new URLSearchParams(body);
      // RFC 6749 2.3.1: id and secret are form-encoded before Basic encoding.
      const basic = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
      const [id, secret] = basic.split(':').map((part) => decodeURIComponent(part.replace(/\+/g, ' ')));
      if (id !== 'dashboard' || secret !== SECRET) return json(401, { error: 'invalid_client' });
      if (idp.down) return json(503, { error: 'temporarily_unavailable' });
      if (form.get('grant_type') === 'refresh_token') {
        // authentik rotates: the old token is used up, a new one comes back.
        const sub = idp.refresh.get(form.get('refresh_token'));
        idp.refresh.delete(form.get('refresh_token'));
        if (!sub) return json(400, { error: 'invalid_grant' });
        const next = randomBytes(16).toString('hex');
        const access = randomBytes(16).toString('hex');
        idp.refresh.set(next, sub);
        idp.access.set(access, sub);
        return json(200, { access_token: access, token_type: 'Bearer', expires_in: 300, refresh_token: next });
      }
      const code = idp.codes.get(form.get('code'));
      idp.codes.delete(form.get('code'));
      const challenge = createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
      if (!code || code.challenge !== challenge) return json(400, { error: 'invalid_grant' });
      const t = Math.floor(Date.now() / 1000);
      // As authentik: a refresh token only when offline_access was asked for.
      const refresh = String(code.scope || '').split(' ').includes('offline_access') && !idp.noRefresh ? randomBytes(16).toString('hex') : null;
      if (refresh) idp.refresh.set(refresh, 'user-1');
      idp.access.set(idp.accessToken, 'user-1'); // userinfo answers for the sign-in's own access token
      json(200, {
        access_token: idp.accessToken, token_type: 'Bearer', expires_in: 300, ...(refresh ? { refresh_token: refresh } : {}),
        id_token: jwt({ iss: issuer.href, aud: 'dashboard', sub: 'user-1', name: 'Test Person', iat: t, exp: t + 300, nonce: idp.nonceOverride || code.nonce }),
      });
    });
    return undefined;
  }
  if (url.pathname === '/o/userinfo') {
    const sub = idp.access.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!sub) return json(401, { error: 'invalid_token' });
    if (idp.userinfo === 'challenge') {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer error="invalid_token"' });
      return res.end();
    }
    return json(200, { sub: idp.userinfo === 'other' ? 'user-2' : sub, groups: idp.groups });
  }
  return json(404, {});
}

const site = mkdtempSync(join(tmpdir(), 'hhd-auth-'));
const warnings = [];
const infos = [];
let devices;
let clock = Date.now();
let server;
let port;

before(async () => {
  idpServer = createServer(idpHandler);
  await new Promise((done) => idpServer.listen(0, '127.0.0.1', done));
  issuer = new URL(`http://127.0.0.1:${idpServer.address().port}/o/`);
  writeFileSync(join(site, 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(site, 'welcome.html'), '<!doctype html><title>w</title>');
  writeFileSync(join(site, 'pair.html'), '<!doctype html><title>p</title>');
  writeFileSync(join(site, 'icon.png'), 'icon');
  devices = createDevices({ store: jsonFile(join(site, 'data', 'devices.json')), now: () => clock });
  const auth = createAuth({
    devices,
    issuer, publicUrl: new URL('http://dashboard.test'), clientId: 'dashboard', clientSecret: SECRET,
    sessions: createSessions({ store: jsonFile(join(site, 'data', 'sessions.json')), now: () => clock }),
    insecure: true, now: () => clock, log: { warn: (m) => warnings.push(m), info: (m) => infos.push(m) },
  });
  server = createServer(createHandler({ mode: 'demo', root: site, auth }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
});
after(() => {
  server.close();
  idpServer.close();
  rmSync(site, { recursive: true, force: true });
});
beforeEach(() => {
  idp.nonceOverride = null;
  clock = Date.now();
});

function call(path, { method = 'GET', cookie = '', headers = {}, body } = {}) {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { ...(cookie ? { cookie } : {}), ...headers } }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const cookieOf = (res, name) => (res.headers['set-cookie'] || []).find((c) => c.startsWith(`${name}=`));
const valueOf = (setCookie) => setCookie.split(';')[0];

/** Start a login and let the fake provider "sign the person in". */
async function startLogin() {
  const res = await call('/auth/login');
  assert.equal(res.status, 302);
  const to = new URL(res.headers.location);
  const q = to.searchParams;
  const code = `code-${Math.random()}`;
  idp.codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), scope: q.get('scope') });
  return { to, q, code, loginCookie: valueOf(cookieOf(res, 'hhd_login')) };
}

async function signIn() {
  const { q, code, loginCookie } = await startLogin();
  const res = await call(`/auth/callback?code=${code}&state=${q.get('state')}`, { cookie: loginCookie });
  assert.equal(res.status, 303, warnings.join(' | '));
  return valueOf(cookieOf(res, 'hhd_session'));
}

test('without a session: pages go to sign-in, the API answers 401, health stays open', async () => {
  assert.equal((await call('/')).headers.location, '/welcome.html');
  assert.equal((await call('/welcome.html')).status, 200, 'the sign-in choice is open');
  assert.equal((await call('/pair.html')).status, 200, 'the pairing page is open');
  assert.equal((await call('/icon.png')).status, 200, 'a phone fetches the icon for its Home Screen without the session');
  assert.equal((await call('/api/devices')).status, 401);
  assert.equal((await call('/index.html')).status, 302);
  assert.equal((await call('/api/me')).status, 401);
  assert.equal((await call('/api/info')).status, 401);
  assert.equal((await call('/healthz')).status, 200);
});

test('the login request uses PKCE S256, a state, a nonce and the fixed redirect URI', async () => {
  const { to, q, loginCookie } = await startLogin();
  assert.equal(to.origin + to.pathname, `${issuer.origin}/o/authorize`);
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('redirect_uri'), 'http://dashboard.test/auth/callback');
  assert.ok(q.get('state').length >= 32 && q.get('nonce').length >= 32);
  assert.ok(!q.has('client_secret'));
  // The browser carries its own sign-in, sealed: nothing in it can be read or used from the cookie alone.
  const carried = Buffer.from(loginCookie.split('=')[1], 'base64url').toString('latin1');
  for (const part of ['state', 'nonce', 'verifier', q.get('state'), q.get('nonce')]) assert.ok(!loginCookie.includes(part) && !carried.includes(part), `${part} is not readable`);
});

test('a full sign-in gives an HttpOnly session that opens the dashboard', async () => {
  const { q, code, loginCookie } = await startLogin();
  const res = await call(`/auth/callback?code=${code}&state=${q.get('state')}`, { cookie: loginCookie });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/');
  const set = cookieOf(res, 'hhd_session');
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  assert.match(set, /Max-Age=604800/, '7 days');
  assert.match(cookieOf(res, 'hhd_login'), /Max-Age=0/, 'the login cookie is cleared');
  assert.ok(!res.body.includes('token'));
  const session = valueOf(set);
  assert.equal((await call('/', { cookie: session })).status, 200);
  const me = await call('/api/me', { cookie: session });
  assert.deepEqual(JSON.parse(me.body), { signedIn: true, via: 'oidc', kind: 'person', name: 'Test Person' });
  assert.ok(!me.body.includes('user-1') && !me.body.includes(idp.accessToken), 'no subject id or token reaches the browser');
});

test('a callback is refused without the login cookie, with another state, or a second time', async () => {
  const a = await startLogin();
  const b = await startLogin();
  assert.equal((await call(`/auth/callback?code=${a.code}&state=${a.q.get('state')}`)).status, 400, 'no cookie');
  assert.equal((await call(`/auth/callback?code=${a.code}&state=${b.q.get('state')}`, { cookie: a.loginCookie })).status, 400, 'state of another login');
  const c = await startLogin();
  const path = `/auth/callback?code=${c.code}&state=${c.q.get('state')}`;
  assert.equal((await call(path, { cookie: c.loginCookie })).status, 303);
  const asked = idp.tokenCalls;
  assert.equal((await call(path, { cookie: c.loginCookie })).status, 400, 'used once');
  assert.equal(idp.tokenCalls, asked, 'refused here, without asking the provider');
});

test('a wrong nonce, a wrong PKCE verifier or an error from the provider is refused', async () => {
  idp.nonceOverride = 'another-nonce';
  const a = await startLogin();
  assert.equal((await call(`/auth/callback?code=${a.code}&state=${a.q.get('state')}`, { cookie: a.loginCookie })).status, 400, 'nonce');
  idp.nonceOverride = null;
  const b = await startLogin();
  idp.codes.set(b.code, { challenge: 'not-the-challenge', nonce: b.q.get('nonce') });
  assert.equal((await call(`/auth/callback?code=${b.code}&state=${b.q.get('state')}`, { cookie: b.loginCookie })).status, 400, 'pkce');
  const c = await startLogin();
  assert.equal((await call(`/auth/callback?error=access_denied&state=${c.q.get('state')}`, { cookie: c.loginCookie })).status, 400, 'denied');
});

test('a forged or expired session is refused', async () => {
  assert.equal((await call('/api/me', { cookie: 'hhd_session=forged' })).status, 401);
  const session = await signIn();
  assert.equal((await call('/api/me', { cookie: session })).status, 200);
  clock += 7 * DAY + 60_000;
  assert.equal((await call('/api/me', { cookie: session })).status, 401, 'unused for just over 7 days');
});

test('a person session is renewed by use, up to 30 days after sign-in', async () => {
  const session = await signIn();
  for (let day = 6; day <= 18; day += 6) {
    clock += 6 * DAY;
    const used = await call('/api/me', { cookie: session });
    assert.equal(used.status, 200, `still in on day ${day}`);
    assert.match(cookieOf(used, 'hhd_session') || '', /Max-Age=604800/, `the cookie is renewed on day ${day}`);
  }
  clock += 6 * DAY; // day 24: the cookie may not outlive day 30
  assert.match(cookieOf(await call('/api/me', { cookie: session }), 'hhd_session') || '', /Max-Age=518400/, 'capped at 30 days');
  clock += 6 * DAY + 60_000;
  assert.equal((await call('/api/me', { cookie: session })).status, 401, 'out after 30 days, used or not');
});

test('person sessions survive a restart; the file holds no session id; logout removes it from disk', async () => {
  const session = await signIn();
  const id = session.split('=')[1];
  const file = join(site, 'data', 'sessions.json');
  assert.ok(!readFileSync(file, 'utf8').includes(id), 'only a hash is stored');
  const reloaded = createSessions({ store: jsonFile(file), now: () => clock });
  assert.ok(reloaded.check(id), 'a new process reads the same session');
  await call('/auth/logout', { method: 'POST', cookie: session, headers: ORIGIN });
  assert.equal(createSessions({ store: jsonFile(file), now: () => clock }).check(id), null, 'gone from disk');
});

test('logout ends the session; a cross-site logout is refused', async () => {
  const session = await signIn();
  assert.equal((await call('/auth/logout', { method: 'POST', cookie: session, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call('/api/me', { cookie: session })).status, 200, 'still signed in');
  const out = await call('/auth/logout', { method: 'POST', cookie: session, headers: { origin: 'http://dashboard.test' } });
  assert.equal(out.status, 204);
  assert.match(cookieOf(out, 'hhd_session'), /Max-Age=0/);
  assert.equal((await call('/api/me', { cookie: session })).status, 401);
  assert.equal((await call('/auth/signed-out')).status, 200);
});

test('the notice pages are styled, translatable and load only this site', async () => {
  for (const [path, status, title] of [['/auth/signed-out', 200, 'Signed out'], ['/auth/callback?code=x&state=y', 400, 'Sign-in failed'], ['/auth/nothing', 404, 'Page not found']]) {
    const res = await call(path);
    assert.equal(res.status, status, path);
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe|\*/);
    const page = res.body;
    assert.match(page, new RegExp(`<h1 data-t="\\w+">${title}</h1>`));
    for (const asset of ['/css/pair.css', '/js/pair.js']) assert.ok(page.includes(asset), `${path} loads ${asset}`);
  }
});

const back = ({ code, q }, cookie) => call(`/auth/callback?code=${code}&state=${q.get('state')}`, { cookie });

test('however many sign-ins a visitor starts or spoils, another person finishes theirs', async () => {
  const mine = await startLogin();
  for (let i = 0; i < 250; i += 1) {
    const theirs = await call('/auth/login');
    await call(`/auth/callback?error=access_denied&state=${new URL(theirs.headers.location).searchParams.get('state')}`, { cookie: valueOf(cookieOf(theirs, 'hhd_login')) });
  }
  assert.equal((await back(mine, mine.loginCookie)).status, 303);
});

test('a sign-in cookie that was changed, is ten minutes old or was sealed for something else is refused', async () => {
  const a = await startLogin();
  const [name, value] = a.loginCookie.split('=');
  const at = value.length - 5;
  const changed = value.slice(0, at) + (value[at] === 'A' ? 'B' : 'A') + value.slice(at + 1);
  assert.equal((await back(a, `${name}=${changed}`)).status, 400, 'changed');
  assert.equal((await back(a, `${name}=${a.q.get('state')}`)).status, 400, 'the bare state');
  const forged = JSON.stringify({ state: a.q.get('state'), keep: { nonce: 'n', verifier: 'v' }, expires: clock + 60_000 });
  assert.equal((await back(a, `${name}=${tokenSeal(SECRET).seal(forged)}`)).status, 400, 'sealed as a refresh token');
  assert.equal(tokenSeal(SECRET, 'login-v1').open(tokenSeal(SECRET).seal('x')), null, 'each purpose has its own key');
  clock += 10 * 60_000;
  assert.equal((await back(a, a.loginCookie)).status, 400, 'too late');
});

test('settings: https only, all values required, none by default', () => {
  assert.deepEqual(authSettings({}), { mode: 'none' });
  const ok = { AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.example/o/', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 's', PUBLIC_URL: 'https://dash.example' };
  assert.equal(authSettings(ok).idleMs, 7 * DAY);
  assert.equal(authSettings(ok).maxMs, 30 * DAY);
  assert.equal(authSettings({ ...ok, SESSION_IDLE_DAYS: '2', SESSION_MAX_DAYS: '14' }).maxMs, 14 * DAY);
  assert.throws(() => authSettings({ ...ok, SESSION_IDLE_DAYS: '0' }), /SESSION_IDLE_DAYS/);
  assert.throws(() => authSettings({ ...ok, SESSION_IDLE_DAYS: 'x' }), /SESSION_IDLE_DAYS/);
  assert.throws(() => authSettings({ ...ok, SESSION_IDLE_DAYS: '10', SESSION_MAX_DAYS: '5' }), /SESSION_MAX_DAYS/);
  assert.throws(() => authSettings({ ...ok, SESSION_MAX_DAYS: '400' }), /SESSION_MAX_DAYS/);
  assert.throws(() => authSettings({ ...ok, OIDC_ISSUER: 'http://id.example/o/' }), /https/);
  assert.throws(() => authSettings({ ...ok, PUBLIC_URL: 'http://dash.example' }), /https/);
  assert.throws(() => authSettings({ ...ok, OIDC_CLIENT_SECRET: '' }), /OIDC_CLIENT_SECRET/);
  assert.throws(() => authSettings({ ...ok, SESSION_HOURS: '12' }), /SESSION_HOURS was replaced/, 'an old setting is not silently ignored');
  assert.throws(() => authSettings({ AUTH_MODE: 'proxy' }), /AUTH_MODE/);
});

// ── Pairing ──────────────────────────────────────────────────────────────────
const ORIGIN = { origin: 'http://dashboard.test' };

async function startPairing() {
  const res = await call('/auth/pair/start', { method: 'POST', headers: ORIGIN });
  assert.equal(res.status, 200);
  return { code: JSON.parse(res.body).code, pairCookie: valueOf(cookieOf(res, 'hhd_pair')) };
}
const approve = (session, code, name = 'Kitchen screen') =>
  call('/api/devices/approve', { method: 'POST', cookie: session, headers: ORIGIN, body: { code, name } });

async function pairDevice(person, name = 'Kitchen screen') {
  const { code, pairCookie } = await startPairing();
  assert.equal((await approve(person, code.toLowerCase().replace(/(.{4})/, '$1-'), name)).status, 200, 'case and separators do not matter');
  const poll = await call('/auth/pair/poll', { cookie: pairCookie });
  assert.deepEqual(JSON.parse(poll.body), { status: 'approved' });
  return { device: valueOf(cookieOf(poll, 'hhd_device')), poll, pairCookie, code };
}

test('a tablet gets a code, waits, and is let in once a person approves it', async () => {
  const { code, pairCookie } = await startPairing();
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/, 'eight characters without 0, O, 1 or I');
  assert.deepEqual(JSON.parse((await call('/auth/pair/poll', { cookie: pairCookie })).body), { status: 'pending' });
  const person = await signIn();
  assert.equal((await approve(person, code)).status, 200);
  const poll = await call('/auth/pair/poll', { cookie: pairCookie });
  const set = cookieOf(poll, 'hhd_device');
  assert.match(set, /HttpOnly/);
  assert.match(set, new RegExp(`Max-Age=${3 * 24 * 3600}`), "the device cookie lasts 3 days, renewed with use");
  const device = valueOf(set);
  assert.equal((await call('/', { cookie: device })).status, 200);
  assert.deepEqual(JSON.parse((await call('/api/me', { cookie: device })).body), { signedIn: true, via: 'oidc', kind: 'device', name: 'Kitchen screen' });
  assert.deepEqual(JSON.parse((await call('/auth/pair/poll', { cookie: pairCookie })).body), { status: 'expired' }, 'the code is used once');
  assert.equal((await approve(person, code)).status, 404, 'and cannot be approved again');
});

test('only a signed-in person approves; a device cannot pair or remove devices', async () => {
  const { code } = await startPairing();
  assert.equal((await approve('', code)).status, 401);
  const person = await signIn();
  const { device } = await pairDevice(person);
  assert.equal((await approve(device, code)).status, 403);
  assert.equal((await call('/api/devices', { cookie: device })).status, 403);
  const id = JSON.parse((await call('/api/devices', { cookie: person })).body).devices[0].id;
  assert.equal((await call(`/api/devices/${id}`, { method: 'DELETE', cookie: device, headers: ORIGIN })).status, 403);
});

test('letting a device in asks for a sign-in in the last 10 minutes', async () => {
  clock -= 10 * 60 * 1000 + 1;
  const person = await signIn();
  clock = Date.now();
  const { code, pairCookie } = await startPairing();
  const late = await approve(person, code);
  assert.deepEqual([late.status, JSON.parse(late.body).error], [403, 'needs a recent sign-in (within 10 minutes)']);
  assert.deepEqual(JSON.parse((await call('/auth/pair/poll', { cookie: pairCookie })).body), { status: 'pending' }, 'the device waits');
  assert.equal((await approve(await signIn(), code)).status, 200, 'after signing in again');
  assert.deepEqual(JSON.parse((await call('/auth/pair/poll', { cookie: pairCookie })).body), { status: 'approved' });
});

test('a wrong code is refused, and guessing stops after five misses', async () => {
  const person = await signIn();
  const { code } = await startPairing();
  for (let i = 0; i < 5; i += 1) assert.equal((await approve(person, 'AAAAAAAA')).status, 404);
  assert.equal((await approve(person, code)).status, 429, 'even the right code, for this person, for a while');
  assert.equal((await approve(await signIn(), code)).status, 200, 'another person is not blocked');
});

test('a code expires after five minutes; a name is required; other sites are refused', async () => {
  const person = await signIn();
  const { code, pairCookie } = await startPairing();
  assert.equal((await approve(person, code, '  ')).status, 400);
  assert.equal((await call('/auth/pair/start', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call('/api/devices/approve', { method: 'POST', cookie: person, headers: { origin: 'https://evil.example' }, body: { code, name: 'x' } })).status, 403);
  clock += 5 * 60 * 1000 + 1;
  const fresh = await signIn();
  assert.equal((await approve(fresh, code)).status, 404);
  assert.deepEqual(JSON.parse((await call('/auth/pair/poll', { cookie: pairCookie })).body), { status: 'expired' });
});

test('removing a device ends its session at once', async () => {
  const person = await signIn();
  const { device } = await pairDevice(person, 'Tablet to remove');
  const list = JSON.parse((await call('/api/devices', { cookie: person })).body).devices;
  const mine = list.find((d) => d.name === 'Tablet to remove');
  assert.ok(!JSON.stringify(list).includes('tokenHash'), 'no token hash leaves the server');
  assert.equal((await call(`/api/devices/${mine.id}`, { method: 'DELETE', cookie: person, headers: ORIGIN })).status, 200);
  assert.equal((await call('/api/me', { cookie: device })).status, 401);
});

test('a device session ends after 3 days without use, is renewed by use, and survives a restart', async () => {
  const person = await signIn();
  const { device } = await pairDevice(person);
  // A tablet in use: every couple of days for two weeks, never asked to pair again.
  for (let day = 0; day < 14; day += 2) {
    clock += 2 * 24 * 3600 * 1000;
    const used = await call('/api/me', { cookie: device });
    assert.equal(used.status, 200, `still in on day ${day + 2}`);
    if (day === 0) assert.match(cookieOf(used, 'hhd_device') || '', /Max-Age=259200/, 'the cookie is renewed with the session (3 days)');
  }
  const reloaded = createDevices({ store: jsonFile(join(site, 'data', 'devices.json')), now: () => clock });
  assert.ok(reloaded.check(device.split('=')[1]), 'a new process reads the same device');
  clock += 3 * 24 * 3600 * 1000 + 60_000;
  assert.equal((await call('/api/me', { cookie: device })).status, 401, 'silent for just over 3 days (lost or stolen): out');
});

test('a person can still sign out on a tablet without undoing its pairing', async () => {
  const person = await signIn();
  const { device } = await pairDevice(person);
  assert.equal((await call('/auth/logout', { method: 'POST', cookie: device, headers: ORIGIN })).status, 204);
  assert.equal((await call('/api/me', { cookie: device })).status, 200);
  // Someone who signs in on the paired tablet itself is a person there, and signing out gives the tablet back.
  const me = async (cookie) => JSON.parse((await call('/api/me', { cookie })).body).kind;
  const devices = async () => JSON.parse((await call('/api/devices', { cookie: person })).body).devices.map((d) => d.id);
  const before = await devices();
  const both = `${await signIn()}; ${device}`;
  assert.equal(await me(both), 'person');
  const out = await call('/auth/logout', { method: 'POST', cookie: both, headers: ORIGIN });
  assert.equal(out.status, 204);
  assert.equal(cookieOf(out, 'hhd_device'), undefined, 'the tablet keeps its cookie');
  assert.equal(await me(both), 'device', 'also when the browser still sends the ended session');
  assert.deepEqual(await devices(), before, 'the same device, so it keeps its PINs and rights');
});

test('many devices that start pairing do not push out a tablet that is waiting', async () => {
  const start = () => call('/auth/pair/start', { method: 'POST', headers: ORIGIN });
  const ask = (cookie) => call('/auth/pair/poll', { cookie }).then((res) => JSON.parse(res.body).status);
  clock += 6 * 60_000; // earlier codes are gone
  const person = await signIn();
  const tablet = await startPairing();
  assert.equal(await ask(tablet.pairCookie), 'pending');
  for (let i = 0; i < 250; i += 1) assert.equal((await start()).status, 200, 'there is always room while nobody waits for the others');
  assert.equal((await approve(person, tablet.code)).status, 200);
  for (let i = 0; i < 100; i += 1) await start();
  clock += 60_000; // approved, but its browser was slow to ask again
  for (let i = 0; i < 100; i += 1) await start();
  assert.equal(await ask(tablet.pairCookie), 'approved');
});

test('at most 100 devices wait for a code at once; one more is refused until one stops asking', async () => {
  clock += 6 * 60_000;
  const waiting = [];
  for (let i = 0; i < 100; i += 1) {
    const one = await startPairing();
    await call('/auth/pair/poll', { cookie: one.pairCookie });
    waiting.push(one);
  }
  const start = () => call('/auth/pair/start', { method: 'POST', headers: ORIGIN });
  assert.equal((await start()).status, 429);
  clock += 16_000;
  for (const one of waiting.slice(1)) await call('/auth/pair/poll', { cookie: one.pairCookie });
  assert.equal((await start()).status, 200, 'the first one stopped asking');
  assert.equal(JSON.parse((await call('/auth/pair/poll', { cookie: waiting[1].pairCookie })).body).status, 'pending', 'the others still wait');
  assert.equal(JSON.parse((await call('/auth/pair/poll', { cookie: waiting[0].pairCookie })).body).status, 'expired');
  clock += 6 * 60_000;
});

test('codes are read without case or separators', () => {
  assert.equal(normalizeCode(' abcd-ef 23 '), 'ABCDEF23');
  assert.equal(normalizeCode(undefined), '');
});

test('a request that fails answers 500 and the server keeps running', async () => {
  const broken = { handle: async () => { throw Object.assign(new Error('secret detail'), { code: 'EROFS' }); }, session: () => null };
  const logged = [];
  const handler = createHandler({ mode: 'demo', root: site, auth: broken, log: { error: (m) => logged.push(m) } });
  const other = createServer(handler);
  await new Promise((done) => other.listen(0, '127.0.0.1', done));
  const fetchOne = (path) => new Promise((done) => request({ host: '127.0.0.1', port: other.address().port, path }, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => done({ status: res.statusCode, type: res.headers['content-type'], body }));
  }).end());
  const page = await fetchOne('/');
  const api = await fetchOne('/api/me');
  other.close();
  assert.equal(page.status, 500);
  assert.match(page.body, /<h1 data-t="errorTitle">/, 'a browser gets the styled error page');
  assert.ok(!page.body.includes('secret detail'));
  assert.deepEqual([api.status, api.type.startsWith('application/json')], [500, true], 'the API gets JSON');
  assert.deepEqual(logged, ['request failed (EROFS)', 'request failed (EROFS)'], 'the error name only, not its message');
});

// Step 10: the 15-minute identity check, with an access group.
test('identity check: kept while in the group; ended when removed, refused or without a token; kept while the provider is down', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhd-identity-'));
  const lines = [];
  const auth2 = createAuth({
    devices: createDevices({ store: jsonFile(join(dir, 'devices.json')) }),
    issuer, publicUrl: new URL('http://dashboard.test'), clientId: 'dashboard', clientSecret: SECRET, accessGroup: 'dashboard-users',
    sessions: createSessions({ store: jsonFile(join(dir, 'sessions.json')) }),
    insecure: true, log: { warn: (m) => lines.push(m), info: (m) => lines.push(m) },
  });
  const srv = createServer(createHandler({ mode: 'demo', root: site, auth: auth2 }));
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const call2 = (path, { method = 'GET', cookie = '', headers = {} } = {}) => new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port: srv.address().port, path, method, headers: { ...(cookie ? { cookie } : {}), ...headers } }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
  const signIn2 = async () => {
    const res = await call2('/auth/login');
    const q = new URL(res.headers.location).searchParams;
    const code = `code-${Math.random()}`;
    idp.codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), scope: q.get('scope') });
    const back = await call2(`/auth/callback?code=${code}&state=${q.get('state')}`, { cookie: valueOf(cookieOf(res, 'hhd_login')) });
    return { scope: q.get('scope'), status: back.status, cookie: back.status === 303 ? valueOf(cookieOf(back, 'hhd_session')) : null };
  };
  const me = async (cookie) => (await call2('/api/me', { cookie })).status;
  try {
    idp.groups = ['dashboard-users'];
    const first = await signIn2();
    assert.ok(first.scope.split(' ').includes('offline_access'), 'asks for a refresh token');
    assert.equal(first.status, 303);
    const sealedBefore = readFileSync(join(dir, 'sessions.json'), 'utf8');
    for (const token of idp.refresh.keys()) assert.ok(!sealedBefore.includes(token), 'the refresh token is kept sealed, never as it is');
    assert.deepEqual(await auth2.recheck(), { checked: 1, ended: 0, unreachable: 0 });
    assert.equal(await me(first.cookie), 200);
    assert.notEqual(readFileSync(join(dir, 'sessions.json'), 'utf8'), sealedBefore, 'the rotated token is kept');
    assert.deepEqual(await auth2.recheck(), { checked: 1, ended: 0, unreachable: 0 }, 'and works the next time');

    idp.down = true;
    assert.deepEqual(await auth2.recheck(), { checked: 1, ended: 0, unreachable: 1 }, 'a provider that is down ends nothing');
    idp.down = false;
    assert.equal(await me(first.cookie), 200);

    idp.groups = ['someone-else'];
    assert.deepEqual(await auth2.recheck(), { checked: 1, ended: 1, unreachable: 0 });
    assert.equal(await me(first.cookie), 401, 'removed from the group: signed out');

    idp.groups = ['dashboard-users'];
    const second = await signIn2();
    idp.refresh.clear();
    assert.deepEqual(await auth2.recheck(), { checked: 1, ended: 1, unreachable: 0 });
    assert.equal(await me(second.cookie), 401, 'refresh refused (deactivated, revoked or expired): signed out');

    idp.noRefresh = true;
    assert.equal((await signIn2()).status, 503, 'no refresh token: sign-in refused rather than unchecked');
    idp.noRefresh = false;
    assert.ok(lines.some((l) => l.includes('offline_access')));
    assert.ok(!lines.join('\n').includes('user-1'), 'counts only on the log');
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a provider that hangs does not stall the identity check: it counts as not reachable and the next check runs', { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhd-stall-'));
  const auth3 = createAuth({
    devices: createDevices({ store: jsonFile(join(dir, 'devices.json')) }),
    issuer, publicUrl: new URL('http://dashboard.test'), clientId: 'dashboard', clientSecret: SECRET, accessGroup: 'dashboard-users',
    sessions: createSessions({ store: jsonFile(join(dir, 'sessions.json')) }),
    insecure: true, timeoutMs: 300, log: { warn() {}, info() {} },
  });
  const srv = createServer(createHandler({ mode: 'demo', root: site, auth: auth3 }));
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  try {
    const res = await new Promise((done) => request({ host: '127.0.0.1', port: srv.address().port, path: '/auth/login' }, done).end());
    res.resume();
    const q = new URL(res.headers.location).searchParams;
    const code = `code-${Math.random()}`;
    idp.codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), scope: q.get('scope') });
    const login = valueOf(cookieOf(res, 'hhd_login'));
    const back = await new Promise((done) => request({ host: '127.0.0.1', port: srv.address().port, path: `/auth/callback?code=${code}&state=${q.get('state')}`, headers: { cookie: login } }, done).end());
    back.resume();
    assert.equal(back.statusCode, 303);
    idp.stallMs = 3000;
    const started = Date.now();
    assert.deepEqual(await auth3.recheck(), { checked: 1, ended: 0, unreachable: 1 });
    assert.ok(Date.now() - started < 2000, 'gave up within the timeout');
    idp.stallMs = 0;
    assert.deepEqual(await auth3.recheck(), { checked: 1, ended: 0, unreachable: 0 }, 'the next check runs');
  } finally {
    idp.stallMs = 0;
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('identity check: a userinfo refusal or an answer for another person ends the session', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhd-refuse-'));
  const auth4 = createAuth({
    devices: createDevices({ store: jsonFile(join(dir, 'devices.json')) }),
    issuer, publicUrl: new URL('http://dashboard.test'), clientId: 'dashboard', clientSecret: SECRET, accessGroup: 'dashboard-users',
    sessions: createSessions({ store: jsonFile(join(dir, 'sessions.json')) }),
    insecure: true, log: { warn() {}, info() {} },
  });
  const srv = createServer(createHandler({ mode: 'demo', root: site, auth: auth4 }));
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const get = (path, headers = {}) => new Promise((done) => request({ host: '127.0.0.1', port: srv.address().port, path, headers }, (res) => { res.resume(); done(res); }).end());
  const signIn4 = async () => {
    const res = await get('/auth/login');
    const q = new URL(res.headers.location).searchParams;
    const code = `code-${Math.random()}`;
    idp.codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), scope: q.get('scope') });
    const back = await get(`/auth/callback?code=${code}&state=${q.get('state')}`, { cookie: valueOf(cookieOf(res, 'hhd_login')) });
    assert.equal(back.statusCode, 303);
  };
  try {
    for (const mode of ['challenge', 'other']) {
      idp.userinfo = 'ok';
      await signIn4();
      idp.userinfo = mode;
      assert.deepEqual(await auth4.recheck(), { checked: 1, ended: 1, unreachable: 0 }, mode);
    }
  } finally {
    idp.userinfo = 'ok';
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with an access group, sign-in itself needs the group', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhd-group-'));
  const auth5 = createAuth({
    devices: createDevices({ store: jsonFile(join(dir, 'devices.json')) }),
    issuer, publicUrl: new URL('http://dashboard.test'), clientId: 'dashboard', clientSecret: SECRET, accessGroup: 'dashboard-users',
    sessions: createSessions({ store: jsonFile(join(dir, 'sessions.json')) }),
    insecure: true, log: { warn() {}, info() {} },
  });
  const srv = createServer(createHandler({ mode: 'demo', root: site, auth: auth5 }));
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  const get = (path, headers = {}) => new Promise((done) => request({ host: '127.0.0.1', port: srv.address().port, path, headers }, (res) => { res.resume(); done(res); }).end());
  const signIn5 = async () => {
    const res = await get('/auth/login');
    const q = new URL(res.headers.location).searchParams;
    const code = `code-${Math.random()}`;
    idp.codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), scope: q.get('scope') });
    return get(`/auth/callback?code=${code}&state=${q.get('state')}`, { cookie: valueOf(cookieOf(res, 'hhd_login')) });
  };
  try {
    idp.refresh.clear();
    idp.groups = ['someone-else'];
    const refused = await signIn5();
    assert.equal(refused.statusCode, 403, 'not in the group: no session');
    assert.equal(cookieOf(refused, 'hhd_session'), undefined);
    assert.equal(auth5.sessionCount(), 0);
    assert.equal(idp.refresh.size, 0, 'and the refresh token was given back');
    idp.groups = ['dashboard-users'];
    const back = await signIn5();
    assert.equal(back.statusCode, 303);
    assert.equal(auth5.sessionCount(), 1);
    // Signing out gives the refresh token back at the provider; one that is down does not keep anyone signed in.
    const leave = (cookie) => new Promise((done) => request({ host: '127.0.0.1', port: srv.address().port, path: '/auth/logout', method: 'POST', headers: { cookie } }, (res) => { res.resume(); done(res.statusCode); }).end());
    assert.equal(idp.refresh.size, 1);
    assert.equal(await leave(valueOf(cookieOf(back, 'hhd_session'))), 204);
    for (let i = 0; i < 100 && idp.refresh.size; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(idp.refresh.size, 0, 'no token stays valid after signing out');
    const again = await signIn5();
    idp.down = true;
    assert.equal(await leave(valueOf(cookieOf(again, 'hhd_session'))), 204);
    assert.equal(auth5.sessionCount(), 0);
  } finally {
    idp.groups = ['dashboard-users'];
    idp.down = false;
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the log says that someone signed in or out and what they did to a device, never who, which name or which code', async () => {
  infos.length = 0;
  const person = await signIn();
  const { code } = await pairDevice(person, 'Attic screen');
  const { id } = JSON.parse((await call('/api/devices', { cookie: person })).body).devices.find((d) => d.name === 'Attic screen');
  await call(`/api/devices/${id}`, { method: 'PATCH', cookie: person, headers: ORIGIN, body: { name: 'Cellar screen' } });
  await call(`/api/devices/${id}`, { method: 'DELETE', cookie: person, headers: ORIGIN });
  await call('/auth/logout', { method: 'POST', cookie: await signIn(), headers: ORIGIN });
  await call('/auth/logout-everywhere', { method: 'POST', cookie: person, headers: ORIGIN });
  const who = /person ([0-9a-f]{8})/.exec(infos[0])[1];
  assert.deepEqual(infos, [
    `sign-in: person ${who} signed in`, `devices: a device approved by person ${who}`, `devices: tablet ${id} paired`,
    `devices: tablet ${id} renamed by person ${who}`, `devices: tablet ${id} removed by person ${who}`,
    `sign-in: person ${who} signed in`, `sign-out: person ${who}`, `sign-out: person ${who}, everywhere`,
  ]);
  for (const secret of ['user-1', 'Test Person', 'Attic', 'Cellar', code, valueOf(person)]) assert.ok(!infos.join('\n').includes(secret));
});

test('sign out everywhere ends every session of that person, only from this site', async () => {
  const a = await signIn();
  const b = await signIn();
  assert.equal((await call('/auth/logout-everywhere', { method: 'POST', cookie: a, headers: { origin: 'https://elsewhere.example' } })).status, 403);
  assert.equal((await call('/api/me', { cookie: b })).status, 200);
  assert.equal((await call('/auth/logout-everywhere', { method: 'POST', cookie: a })).status, 204);
  assert.equal((await call('/api/me', { cookie: a })).status, 401);
  assert.equal((await call('/api/me', { cookie: b })).status, 401, 'the other session too');
  assert.equal((await call('/auth/logout-everywhere', { method: 'POST', cookie: a })).status, 401);
});

test('a sealed refresh token opens only with the same key and unchanged', () => {
  const one = tokenSeal('first-secret');
  const sealed = one.seal('token-value');
  assert.equal(one.open(sealed), 'token-value');
  assert.equal(tokenSeal('other-secret').open(sealed), null);
  const raw = Buffer.from(sealed, 'base64url');
  raw[raw.length - 1] ^= 1;
  assert.equal(one.open(raw.toString('base64url')), null);
  assert.notEqual(one.seal('token-value'), sealed, 'a new nonce each time');
  const empty = Buffer.from(one.seal(''), 'base64url');
  assert.equal(one.open(empty.toString('base64url')), '');
  assert.equal(one.open(empty.subarray(0, 16).toString('base64url')), null, 'only the first 4 bytes of the seal');
});

test('OIDC_ACCESS_GROUP is optional and must be a name', () => {
  const env = { AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://id.example/o/', OIDC_CLIENT_ID: 'c', OIDC_CLIENT_SECRET: 's', PUBLIC_URL: 'https://d.example' };
  assert.equal(authSettings(env).accessGroup, null);
  assert.equal(authSettings({ ...env, OIDC_ACCESS_GROUP: 'dashboard-users' }).accessGroup, 'dashboard-users');
  assert.throws(() => authSettings({ ...env, OIDC_ACCESS_GROUP: 'a\nb' }), /group name/);
});

test('a person renames a paired device; a device, another site or an empty name cannot', async () => {
  const person = await signIn();
  const { device } = await pairDevice(person, 'Rename me');
  const listed = async () => JSON.parse((await call('/api/devices', { cookie: person })).body).devices;
  const { id } = (await listed()).find((d) => d.name === 'Rename me');
  const rename = (cookie, name, headers = ORIGIN, target = id) => call(`/api/devices/${target}`, { method: 'PATCH', cookie, headers, body: { name } });
  assert.equal((await rename(device, 'Mine')).status, 403, 'a device cannot rename');
  assert.equal((await rename(person, 'Elsewhere', { origin: 'https://evil.example' })).status, 403, 'another site cannot');
  assert.equal((await rename(person, '   ')).status, 400, 'a name is needed');
  assert.equal((await rename(person, 'x', ORIGIN, 'nope')).status, 404);
  const res = await rename(person, `  Kitchen ${'x'.repeat(60)}  `);
  assert.equal(res.status, 200);
  const name = JSON.parse(res.body).device.name;
  assert.ok(name.startsWith('Kitchen') && name.length === 40, 'trimmed, at most 40 characters');
  assert.equal((await listed()).find((d) => d.id === id).name, name);
  assert.equal(JSON.parse((await call('/api/me', { cookie: device })).body).name, name, 'the device keeps its session under the new name');
});
