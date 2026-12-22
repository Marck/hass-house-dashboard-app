// Sign-in. People: OpenID Connect, authorization code flow with PKCE, a nonce
// and a state bound to the browser by a cookie. Devices (a wall tablet): a
// pairing code that a signed-in person approves. The backend keeps every
// session; the browser holds only a random id in an HttpOnly cookie. No token
// from the identity provider is logged or sent to the browser. With an access
// group set (OIDC_ACCESS_GROUP) the refresh token is kept, sealed with a key
// derived from the client secret, and every 15 minutes the backend refreshes
// it and reads the person's groups from userinfo: a person removed from the
// group, deactivated or revoked is signed out within 15 minutes (step 10).
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomInt } from 'node:crypto';
import * as oauth from 'oauth4webapi';
import { NOTICE_CSP, notice } from './notice.js';
import { SESSION_IDLE_DAYS, SESSION_MAX_DAYS } from './sessions.js';

const LOGIN_TTL = 10 * 60 * 1000;
const PAIR_TTL = 5 * 60 * 1000;
const MAX_PENDING = 200;
const MAX_PAIRING = 50;
// Failed approvals per person per pairing window: with 32^8 codes this keeps a
// guess out of reach, and a typo or two costs nothing.
const MAX_MISSES = 5;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const IDENTITY_CHECK_MS = 15 * 60 * 1000;
// oauth4webapi sets no timeout of its own: a provider that never answers would hold a sign-in or the identity check.
const PROVIDER_TIMEOUT_MS = 10_000;
const hash = (id) => createHash('sha256').update(id).digest('base64url');
/** True when the provider was not reached or failed itself, as opposed to answering with a refusal. */
const unreachable = (error) => {
  if (error instanceof oauth.ResponseBodyError || error instanceof oauth.WWWAuthenticateChallengeError) return error.status >= 500;
  if (error instanceof oauth.OperationProcessingError) return Boolean(error.cause && error.cause instanceof Response && error.cause.status >= 500);
  return error instanceof TypeError || ['TimeoutError', 'AbortError'].includes(error && error.name);
};

/** Read the OIDC settings. Throws on anything missing or unsafe. */
export function authSettings(env) {
  const mode = env.AUTH_MODE || 'none';
  if (mode === 'none') return { mode };
  if (mode !== 'oidc') throw new Error('AUTH_MODE must be none or oidc');
  const missing = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'PUBLIC_URL'].filter((key) => !env[key]);
  if (missing.length) throw new Error(`AUTH_MODE=oidc needs ${missing.join(', ')}`);
  const issuer = new URL(env.OIDC_ISSUER);
  const publicUrl = new URL(env.PUBLIC_URL);
  if (issuer.protocol !== 'https:' || publicUrl.protocol !== 'https:') throw new Error('OIDC_ISSUER and PUBLIC_URL must use https');
  if (env.SESSION_HOURS !== undefined) throw new Error('SESSION_HOURS was replaced by SESSION_IDLE_DAYS and SESSION_MAX_DAYS');
  const idleDays = Number(env.SESSION_IDLE_DAYS || SESSION_IDLE_DAYS);
  const maxDays = Number(env.SESSION_MAX_DAYS || SESSION_MAX_DAYS);
  if (!(idleDays >= 1 && idleDays <= 90)) throw new Error('SESSION_IDLE_DAYS must be between 1 and 90');
  if (!(maxDays >= idleDays && maxDays <= 365)) throw new Error('SESSION_MAX_DAYS must be between SESSION_IDLE_DAYS and 365');
  const dataDir = env.DATA_DIR || '/data';
  const day = 24 * 3600 * 1000;
  const accessGroup = env.OIDC_ACCESS_GROUP ? String(env.OIDC_ACCESS_GROUP) : null;
  if (accessGroup && (accessGroup.length > 256 || [...accessGroup].some((ch) => ch.charCodeAt(0) < 32))) throw new Error('OIDC_ACCESS_GROUP must be a group name');
  return {
    mode, issuer, publicUrl, clientId: env.OIDC_CLIENT_ID, clientSecret: env.OIDC_CLIENT_SECRET, idleMs: idleDays * day, maxMs: maxDays * day, dataDir, accessGroup,
  };
}

/** Seals and opens a refresh token (AES-256-GCM) with a key derived from the client secret. */
export function tokenSeal(clientSecret) {
  const key = Buffer.from(hkdfSync('sha256', String(clientSecret), 'house-dashboard', 'refresh-token-v1', 32));
  return {
    seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    /** The token, or null when it was sealed with another key or changed. */
    open(sealed) {
      try {
        const raw = Buffer.from(String(sealed), 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

/** A pairing code as typed: case and separators do not matter. */
export const normalizeCode = (text) => String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const newCode = () => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

export function readJson(req, limit = 2048) {
  return new Promise((done) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) req.destroy();
    });
    req.on('end', () => {
      try {
        done(JSON.parse(body));
      } catch {
        done(null);
      }
    });
    req.on('error', () => done(null));
    req.on('close', () => done(null)); // destroyed for its size: settle instead of waiting forever
  });
}

const HOME = { link: 'toDashboard', href: '/' };
const html = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': NOTICE_CSP };

/**
 * The sign-in routes, the session check and the device API. `devices` is from
 * createDevices(), `sessions` from createSessions(). `insecure` allows plain http to the identity provider and
 * drops the Secure cookie flag; tests only.
 */
export function createAuth({
  issuer, publicUrl, clientId, clientSecret, devices, sessions, accessGroup = null, insecure = false, timeoutMs = PROVIDER_TIMEOUT_MS, now = Date.now, log = console,
}) {
  const client = { client_id: clientId };
  const clientAuth = oauth.ClientSecretBasic(clientSecret);
  const redirectUri = new URL('/auth/callback', publicUrl).href;
  const options = { signal: () => AbortSignal.timeout(timeoutMs), ...(insecure ? { [oauth.allowInsecureRequests]: true } : {}) };
  const secure = !insecure;
  const name = (base) => (secure ? `__Host-${base}` : base);
  const SESSION = name('hhd_session');
  const LOGIN = name('hhd_login');
  const PAIR = name('hhd_pair');
  const DEVICE = name('hhd_device');
  const pending = new Map();
  const pairing = new Map(); // hash of the tablet's pairing secret -> { code, expires, approved }
  const misses = new Map(); // person session hash -> { count, until }
  const sealer = tokenSeal(clientSecret);
  let server = null;
  let checkTimer = null;
  let checking = false;

  async function discover() {
    if (!server) server = await oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer, { ...options, algorithm: 'oidc' }));
    return server;
  }

  const cookie = (key, value, maxAge) => `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

  function prune() {
    const t = now();
    for (const map of [pending, pairing]) for (const [key, value] of map) if (value.expires <= t) map.delete(key);
    for (const [key, value] of misses) if (value.until <= t) misses.delete(key);
  }

  /**
   * Who is asking: a person, a paired device, or null. A use may renew the
   * session and its cookie; without `res` (a stream re-checking) it only looks,
   * so the renewal waits for a request that can carry the new cookie.
   */
  function session(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    const person = sessions.check(cookies[SESSION], Boolean(res));
    if (person) {
      const { session: s, touched } = person;
      if (touched) res.setHeader('Set-Cookie', cookie(SESSION, cookies[SESSION], Math.floor((s.expires - now()) / 1000)));
      return s;
    }
    const found = devices.check(cookies[DEVICE], Boolean(res));
    if (!found) return null;
    if (found.touched && res) res.setHeader('Set-Cookie', cookie(DEVICE, cookies[DEVICE], Math.floor(devices.ttlMs / 1000)));
    return { kind: 'device', name: found.device.name, id: found.device.id };
  }

  function send(res, status, headers, body = '') {
    res.writeHead(status, {
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      // Nothing may load, except where a notice page sets its own policy.
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", ...headers,
    });
    res.end(body);
  }
  const json = (res, status, value, headers = {}) => send(res, status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }, JSON.stringify(value));
  const fail = (res, status = 400) => send(res, status, html, notice('failedTitle', 'failedBody'));
  // A state-changing request from another site is refused. SameSite=Lax already
  // keeps the cookies off it; this also covers requests that carry none.
  const foreign = (req) => Boolean(req.headers.origin) && req.headers.origin !== publicUrl.origin;

  async function login(req, res) {
    prune();
    let as;
    try {
      as = await discover();
    } catch (error) {
      log.warn(`sign-in: identity provider not reachable (${error.code || error.name})`);
      return fail(res, 503);
    }
    // An anonymous visitor can start logins; the oldest unfinished one goes first.
    while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
    const state = oauth.generateRandomState();
    const nonce = oauth.generateRandomNonce();
    const verifier = oauth.generateRandomCodeVerifier();
    pending.set(state, { nonce, verifier, expires: now() + LOGIN_TTL });
    const url = new URL(as.authorization_endpoint);
    url.search = new URLSearchParams({
      // offline_access: a refresh token for the identity check (only kept with an access group).
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: accessGroup ? 'openid profile offline_access' : 'openid profile',
      state, nonce, code_challenge: await oauth.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
    }).toString();
    send(res, 302, { Location: url.href, 'Set-Cookie': cookie(LOGIN, state, LOGIN_TTL / 1000) });
  }

  async function callback(req, res, url) {
    prune();
    const state = parseCookies(req.headers.cookie)[LOGIN];
    const started = state && pending.get(state);
    // The state must be the one this browser started, and is used once.
    if (!started || url.searchParams.get('state') !== state) return fail(res);
    pending.delete(state);
    try {
      const as = await discover();
      const params = oauth.validateAuthResponse(as, client, url.searchParams, state);
      const response = await oauth.authorizationCodeGrantRequest(as, client, clientAuth, params, redirectUri, started.verifier, options);
      const result = await oauth.processAuthorizationCodeResponse(as, client, response, { expectedNonce: started.nonce, requireIdToken: true });
      const claims = oauth.getValidatedIdTokenClaims(result);
      const label = String(claims.name || claims.preferred_username || '').slice(0, 80);
      // Without a refresh token the identity check could not run: refused rather than unchecked.
      if (accessGroup && !result.refresh_token) {
        log.warn('sign-in: no refresh token; the identity provider must allow offline_access and the refresh_token grant');
        return fail(res, 503);
      }
      // The provider's own policy should already refuse anyone else; checked here as well, as the identity check does.
      if (accessGroup) {
        const info = await oauth.processUserInfoResponse(as, client, claims.sub, await oauth.userInfoRequest(as, client, result.access_token, options));
        if (!Array.isArray(info.groups) || !info.groups.includes(accessGroup)) {
          log.warn('sign-in: refused, not in the access group');
          return fail(res, 403);
        }
      }
      const { id, session: s } = sessions.add(claims.sub, label, accessGroup ? sealer.seal(result.refresh_token) : null);
      send(res, 303, { Location: '/', 'Set-Cookie': [cookie(SESSION, id, Math.floor((s.expires - now()) / 1000)), cookie(LOGIN, '', 0)] });
    } catch (error) {
      // The error name only: messages can carry values from the provider.
      log.warn(`sign-in: rejected (${error.code || error.name})`);
      fail(res);
    }
  }

  /**
   * The identity check: for every session, refresh its token and read the
   * person's groups from userinfo. Ended when the provider refuses the refresh
   * (deactivated, revoked, expired), the group is missing, or the session has
   * no token it can use. A provider that cannot be reached ends nothing. Counts
   * only on the log.
   */
  async function recheck() {
    if (!accessGroup || checking) return null;
    checking = true;
    const counts = { checked: 0, ended: 0, unreachable: 0 };
    try {
      let as;
      try {
        as = await discover();
      } catch {
        counts.unreachable = sessions.forCheck().length;
        return counts;
      }
      for (const s of sessions.forCheck()) {
        counts.checked += 1;
        const token = s.refresh && sealer.open(s.refresh);
        let keep = false;
        try {
          if (token) {
            const result = await oauth.processRefreshTokenResponse(as, client, await oauth.refreshTokenGrantRequest(as, client, clientAuth, token, options));
            if (result.refresh_token) sessions.setRefresh(s.key, sealer.seal(result.refresh_token));
            const info = await oauth.processUserInfoResponse(as, client, s.sub, await oauth.userInfoRequest(as, client, result.access_token, options));
            keep = Array.isArray(info.groups) && info.groups.includes(accessGroup);
          }
        } catch (error) {
          // Not reachable (network, timeout, a 5xx): checked again next time. Any other answer ends it.
          if (unreachable(error)) {
            counts.unreachable += 1;
            keep = true;
          }
        }
        if (!keep && sessions.end(s.key)) counts.ended += 1;
      }
      return counts;
    } finally {
      checking = false;
      if (counts.ended || counts.unreachable) log.warn(`identity check: ${counts.checked} checked, ${counts.ended} ended, ${counts.unreachable} not reachable`);
    }
  }

  function logout(req, res, everywhere = false) {
    if (foreign(req)) return send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'forbidden\n');
    const cookies = parseCookies(req.headers.cookie);
    const person = everywhere ? sessions.check(cookies[SESSION], false) : null;
    if (everywhere && !person) return send(res, 401, { 'Content-Type': 'text/plain; charset=utf-8' }, 'sign in\n');
    if (person) sessions.removeAll(person.session.sub);
    else sessions.remove(cookies[SESSION]);
    // A device signs out by being removed under Settings, not here: a child
    // pressing "sign out" on the wall tablet should not undo the pairing.
    send(res, 204, { 'Set-Cookie': cookie(SESSION, '', 0) });
  }

  /** The tablet asks for a code. Its pairing secret goes into a cookie only it holds. */
  function pairStart(req, res) {
    if (foreign(req)) return json(res, 403, { error: 'forbidden' });
    prune();
    while (pairing.size >= MAX_PAIRING) pairing.delete(pairing.keys().next().value);
    let code = newCode();
    const codes = new Set([...pairing.values()].map((p) => p.code));
    while (codes.has(code)) code = newCode();
    const secret = randomBytes(32).toString('base64url');
    pairing.set(hash(secret), { code, expires: now() + PAIR_TTL, approved: null });
    json(res, 200, { code, expiresIn: PAIR_TTL / 1000 }, { 'Set-Cookie': cookie(PAIR, secret, PAIR_TTL / 1000) });
  }

  /** The tablet waits. Once approved, the device session is made here, for the browser that holds the secret. */
  function pairPoll(req, res) {
    prune();
    const secret = parseCookies(req.headers.cookie)[PAIR];
    const key = secret && hash(secret);
    const entry = key && pairing.get(key);
    if (!entry) return json(res, 200, { status: 'expired' });
    if (!entry.approved) return json(res, 200, { status: 'pending' });
    pairing.delete(key);
    const { token } = devices.add(entry.approved);
    json(res, 200, { status: 'approved' }, {
      'Set-Cookie': [cookie(DEVICE, token, Math.floor(devices.ttlMs / 1000)), cookie(PAIR, '', 0)],
    });
  }

  /** A device's name as a person typed it: trimmed, at most 40 characters, never empty. */
  const deviceName = (body) => String((body && body.name) || '').trim().slice(0, 40);

  async function rename(req, res, id) {
    const label = deviceName(await readJson(req));
    if (!label) return json(res, 400, { error: 'name' });
    const device = devices.rename(id, label);
    return device ? json(res, 200, { device }) : json(res, 404, { error: 'not found' });
  }

  async function approve(req, res, who) {
    const miss = misses.get(who.key);
    if (miss && miss.count >= MAX_MISSES && miss.until > now()) return json(res, 429, { error: 'too many tries' });
    const body = await readJson(req);
    const code = normalizeCode(body && body.code);
    const label = deviceName(body);
    if (!label) return json(res, 400, { error: 'name' });
    prune();
    const entry = [...pairing.values()].find((p) => p.code === code && !p.approved);
    if (!entry) {
      const m = miss && miss.until > now() ? miss : { count: 0, until: now() + PAIR_TTL };
      m.count += 1;
      misses.set(who.key, m);
      return json(res, 404, { error: 'code' });
    }
    entry.approved = label;
    json(res, 200, { ok: true });
  }

  /** Handles /auth/*. Returns true when the request was answered. */
  async function handle(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /auth/login') return login(req, res).then(() => true);
    if (route === 'GET /auth/callback') return callback(req, res, url).then(() => true);
    if (route === 'POST /auth/logout') return logout(req, res), true;
    if (route === 'POST /auth/logout-everywhere') return logout(req, res, true), true;
    if (route === 'POST /auth/pair/start') return pairStart(req, res), true;
    if (route === 'GET /auth/pair/poll') return pairPoll(req, res), true;
    if (route === 'GET /auth/signed-out') {
      return send(res, 200, html, notice('signedOutTitle', 'signedOutBody')), true;
    }
    if (url.pathname.startsWith('/auth/')) return send(res, 404, html, notice('notFoundTitle', 'notFoundBody', HOME)), true;
    return false;
  }

  /**
   * /api/devices for a signed-in person. A device session may not pair or
   * remove devices. Returns true when the request was answered.
   */
  async function handleApi(req, res, url, who) {
    if (!url.pathname.startsWith('/api/devices')) return false;
    if (who.kind !== 'person') return json(res, 403, { error: 'a person must be signed in' }), true;
    if (req.method !== 'GET' && foreign(req)) return json(res, 403, { error: 'forbidden' }), true;
    if (req.method === 'GET' && url.pathname === '/api/devices') return json(res, 200, { devices: devices.list() }), true;
    if (req.method === 'POST' && url.pathname === '/api/devices/approve') return approve(req, res, who).then(() => true);
    const m = /^\/api\/devices\/([\w-]{1,32})$/.exec(url.pathname);
    if (req.method === 'DELETE' && m) return json(res, devices.revoke(m[1]) ? 200 : 404, {}), true;
    if (req.method === 'PATCH' && m) return rename(req, res, m[1]).then(() => true);
    return json(res, 404, { error: 'not found' }), true;
  }

  return {
    handle, handleApi, session, foreign, recheck, sessionCount: () => sessions.count(),
    /** Starts the identity check every 15 minutes (with an access group). */
    start() {
      if (!accessGroup || checkTimer) return;
      checkTimer = setInterval(() => { recheck().catch((error) => log.warn(`identity check failed (${error.code || error.name})`)); }, IDENTITY_CHECK_MS);
      if (checkTimer.unref) checkTimer.unref();
    },
    stop() {
      clearInterval(checkTimer);
      checkTimer = null;
    },
  };
}
