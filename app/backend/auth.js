// Sign-in. People: at an identity provider (oidc.js) or with their Home
// Assistant account (hass-login.js), with a state bound to the browser by a
// cookie. Devices (a shared screen): a pairing code that a signed-in person
// approves. The backend keeps every session; the browser holds only a random id
// in an HttpOnly cookie. No token is logged or sent to the browser. Where the
// person can be checked again (an access group, or a Home Assistant account) the
// refresh token is kept, sealed, and every 15 minutes the backend asks with it
// whether that person may still come in: removed, deactivated or revoked means
// signed out within 15 minutes (step 10).
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomInt } from 'node:crypto';
import { NOTICE_CSP, notice } from './notice.js';
import { createOidc } from './oidc.js';
import { SESSION_IDLE_DAYS, SESSION_MAX_DAYS, opaqueSub, signedInRecently } from './sessions.js';
import { SignInRefused } from './signin.js';

const LOGIN_TTL = 10 * 60 * 1000;
const PAIR_TTL = 5 * 60 * 1000;
const MAX_USED = 100; // sign-ins that came back, remembered until they expire so none is used twice
const MAX_PAIRING = 100;
// A tablet asks every 3 seconds whether it was approved. One that did so this recently is still waiting.
const PAIR_WAITING_MS = 15 * 1000;
// Failed approvals per person per pairing window: with 32^8 codes this keeps a
// guess out of reach, and a typo or two costs nothing.
const MAX_MISSES = 5;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const IDENTITY_CHECK_MS = 15 * 60 * 1000;
// A provider that never answers would hold a sign-in or the identity check.
export const PROVIDER_TIMEOUT_MS = 10_000;
const hash = (id) => createHash('sha256').update(id).digest('base64url');
/** An address with nothing but its origin, as a setting gives it. */
function origin(env, key, protocols) {
  let url;
  try {
    url = new URL(env[key]);
  } catch {
    throw new Error(`${key} must be an address`);
  }
  if (!protocols.includes(url.protocol)) throw new Error(`${key} must use ${protocols.map((x) => x.slice(0, -1)).join(' or ')}`);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error(`${key} must be an address without a path`);
  return url;
}

/** Read the sign-in settings. Throws on anything missing or unsafe. */
export function authSettings(env) {
  const mode = env.AUTH_MODE || 'none';
  if (mode === 'none') return { mode };
  if (!['oidc', 'hass'].includes(mode)) throw new Error('AUTH_MODE must be none, oidc or hass');
  const needs = mode === 'oidc' ? ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'PUBLIC_URL'] : ['HASS_PUBLIC_URL', 'PUBLIC_URL'];
  const missing = needs.filter((key) => !env[key]);
  if (missing.length) throw new Error(`AUTH_MODE=${mode} needs ${missing.join(', ')}`);
  const publicUrl = new URL(env.PUBLIC_URL);
  if (publicUrl.protocol !== 'https:') throw new Error('PUBLIC_URL must use https');
  if (env.SESSION_HOURS !== undefined) throw new Error('SESSION_HOURS was replaced by SESSION_IDLE_DAYS and SESSION_MAX_DAYS');
  const idleDays = Number(env.SESSION_IDLE_DAYS || SESSION_IDLE_DAYS);
  const maxDays = Number(env.SESSION_MAX_DAYS || SESSION_MAX_DAYS);
  if (!(idleDays >= 1 && idleDays <= 90)) throw new Error('SESSION_IDLE_DAYS must be between 1 and 90');
  if (!(maxDays >= idleDays && maxDays <= 365)) throw new Error('SESSION_MAX_DAYS must be between SESSION_IDLE_DAYS and 365');
  const day = 24 * 3600 * 1000;
  const shared = { mode, publicUrl, idleMs: idleDays * day, maxMs: maxDays * day, dataDir: env.DATA_DIR || '/data' };
  if (mode === 'hass') {
    // Another way to sign in next to this one is a mistake, not a choice.
    if (Object.keys(env).some((key) => key.startsWith('OIDC_'))) throw new Error('AUTH_MODE=hass does not go with OIDC_ settings');
    // Its login page is Home Assistant's own, so http is as (un)safe here as it already is there.
    return { ...shared, loginUrl: origin(env, 'HASS_PUBLIC_URL', ['https:', 'http:']) };
  }
  const issuer = new URL(env.OIDC_ISSUER);
  if (issuer.protocol !== 'https:') throw new Error('OIDC_ISSUER must use https');
  const accessGroup = env.OIDC_ACCESS_GROUP ? String(env.OIDC_ACCESS_GROUP) : null;
  if (accessGroup && (accessGroup.length > 256 || [...accessGroup].some((ch) => ch.charCodeAt(0) < 32))) throw new Error('OIDC_ACCESS_GROUP must be a group name');
  return { ...shared, issuer, clientId: env.OIDC_CLIENT_ID, clientSecret: env.OIDC_CLIENT_SECRET, accessGroup };
}

/**
 * Seals and opens a text (AES-256-GCM) with a key derived from a secret the backend already has.
 * Each purpose has its own key: what was sealed for one cannot be opened as another.
 */
export function tokenSeal(secret, purpose = 'refresh-token-v1') {
  const TAG = { authTagLength: 16 }; // a shorter tag, which is easier to guess, is refused
  const key = Buffer.from(hkdfSync('sha256', String(secret), 'house-dashboard', purpose, 32));
  return {
    seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv, TAG);
      const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    /** The text, or null when it was sealed with another key or changed. */
    open(sealed) {
      try {
        const raw = Buffer.from(String(sealed), 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), TAG);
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

/** Where the browser comes back after signing in. */
export const redirectOf = (publicUrl) => new URL('/auth/callback', publicUrl).href;

const HOME = { link: 'toDashboard', href: '/' };
const html = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': NOTICE_CSP };

/**
 * The sign-in routes, the session check and the device API. `devices` is from
 * createDevices(), `sessions` from createSessions(). `provider` is the way people sign in and `secret` seals
 * their refresh tokens: the identity provider and its client secret, unless given. `insecure` allows plain
 * http to the identity provider and drops the Secure cookie flag; tests only.
 */
export function createAuth({
  publicUrl, devices, sessions, insecure = false, timeoutMs = PROVIDER_TIMEOUT_MS, now = Date.now, log = console,
  issuer, clientId, clientSecret, accessGroup = null,
  provider = createOidc({ issuer, clientId, clientSecret, redirectUri: redirectOf(publicUrl), accessGroup, insecure, timeoutMs }),
  secret = clientSecret,
}) {
  const secure = !insecure;
  const name = (base) => (secure ? `__Host-${base}` : base);
  const SESSION = name('hhd_session');
  const LOGIN = name('hhd_login');
  const PAIR = name('hhd_pair');
  const DEVICE = name('hhd_device');
  const used = new Map(); // the state of a sign-in that came back -> { expires }
  const pairing = new Map(); // hash of the tablet's pairing secret -> { code, expires, approved, asked }
  const misses = new Map(); // person session hash -> { count, until }
  const sealer = tokenSeal(secret);
  const tickets = tokenSeal(secret, 'login-v1');
  let checkTimer = null;
  let checking = false;

  const cookie = (key, value, maxAge) => `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

  function prune() {
    const t = now();
    for (const map of [used, pairing]) for (const [key, value] of map) if (value.expires <= t) map.delete(key);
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
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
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
    const state = randomBytes(32).toString('base64url');
    let started;
    try {
      started = await provider.begin(state);
    } catch (error) {
      log.warn(`sign-in: identity provider not reachable (${error.code || error.name})`);
      return fail(res, 503);
    }
    // What the way back needs travels in this browser's own cookie, sealed. Nothing is kept here, so
    // a visitor who starts many sign-ins cannot push out another person's.
    const ticket = tickets.seal(JSON.stringify({ state, keep: started.keep, expires: now() + LOGIN_TTL }));
    send(res, 302, { Location: started.url.href, 'Set-Cookie': cookie(LOGIN, ticket, LOGIN_TTL / 1000) });
  }

  async function callback(req, res, url) {
    prune();
    const ticket = tickets.open(parseCookies(req.headers.cookie)[LOGIN]);
    const started = ticket && JSON.parse(ticket);
    // The state must be the one this browser started, within ten minutes, and is used once.
    if (!started || started.expires <= now() || used.has(started.state) || url.searchParams.get('state') !== started.state) return fail(res);
    const { state } = started;
    while (used.size >= MAX_USED) used.delete(used.keys().next().value);
    used.set(state, { expires: started.expires });
    try {
      const who = await provider.finish(url.searchParams, state, started.keep);
      const { id, session: s } = sessions.add(who.sub, who.name.slice(0, 80), who.refresh ? sealer.seal(who.refresh) : null);
      log.info(`sign-in: person ${opaqueSub(who.sub)} signed in`);
      send(res, 303, { Location: '/', 'Set-Cookie': [cookie(SESSION, id, Math.floor((s.expires - now()) / 1000)), cookie(LOGIN, '', 0)] });
    } catch (error) {
      if (error instanceof SignInRefused) {
        log.warn(`sign-in: ${error.message}`);
        return fail(res, error.status);
      }
      // The error name only: messages can carry values from the provider.
      log.warn(`sign-in: rejected (${error.code || error.name})`);
      fail(res, provider.mode === 'hass' && provider.unreachable(error) ? 503 : 400);
    }
  }

  /**
   * The identity check: for every session, ask with its refresh token whether
   * the person may still come in. Ended when the answer is no (deactivated,
   * removed, revoked, expired, out of the group), or the session has no token
   * it can use. A provider that cannot be reached ends nothing. Counts only on
   * the log.
   */
  async function recheck() {
    if (!provider.checks || checking) return null;
    checking = true;
    const counts = { checked: 0, ended: 0, unreachable: 0 };
    try {
      try {
        await provider.ready();
      } catch {
        counts.unreachable = sessions.forCheck().length;
        return counts;
      }
      for (const s of sessions.forCheck()) {
        counts.checked += 1;
        const token = s.refresh && sealer.open(s.refresh);
        let keep = false;
        try {
          if (token && provider.owns(s.sub)) keep = await provider.renew(token, s.sub, (fresh) => sessions.setRefresh(s.key, sealer.seal(fresh)));
        } catch (error) {
          // Not reachable (network, timeout, a 5xx): checked again next time. Any other answer ends it.
          if (provider.unreachable(error)) {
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
    const own = sessions.check(cookies[SESSION], false);
    const left = own && provider.revoke ? sessions.forCheck().filter((s) => (person ? s.sub === own.session.sub : s.key === own.session.key)) : [];
    if (person) sessions.removeAll(person.session.sub);
    else sessions.remove(cookies[SESSION]);
    if (own) log.info(`sign-out: person ${opaqueSub(own.session.sub)}${person ? ', everywhere' : ''}`);
    // The sessions are over here either way; what they held elsewhere is given back, without waiting for it.
    for (const s of left) {
      const token = s.refresh && sealer.open(s.refresh);
      if (token) provider.revoke(token);
    }
    // A device signs out by being removed under Settings, not here: a child
    // pressing "sign out" on the shared screen should not undo the pairing.
    send(res, 204, { 'Set-Cookie': cookie(SESSION, '', 0) });
  }

  /**
   * Makes room for one more pairing. The oldest one that nobody waits for goes first; a tablet that
   * keeps asking, or was approved, is never pushed out. False when every one is waited for.
   */
  function pairRoom() {
    if (pairing.size < MAX_PAIRING) return true;
    const open = [...pairing].filter(([, p]) => !p.approved);
    const left = open.find(([, p]) => !p.asked) || open.find(([, p]) => now() - p.asked > PAIR_WAITING_MS);
    return Boolean(left) && pairing.delete(left[0]);
  }

  /** The tablet asks for a code. Its pairing secret goes into a cookie only it holds. */
  function pairStart(req, res) {
    if (foreign(req)) return json(res, 403, { error: 'forbidden' });
    prune();
    if (!pairRoom()) return json(res, 429, { error: 'too many devices are pairing, try again in a few minutes' });
    let code = newCode();
    const codes = new Set([...pairing.values()].map((p) => p.code));
    while (codes.has(code)) code = newCode();
    const secret = randomBytes(32).toString('base64url');
    pairing.set(hash(secret), { code, expires: now() + PAIR_TTL, approved: null, asked: 0 });
    json(res, 200, { code, expiresIn: PAIR_TTL / 1000 }, { 'Set-Cookie': cookie(PAIR, secret, PAIR_TTL / 1000) });
  }

  /** The tablet waits. Once approved, the device session is made here, for the browser that holds the secret. */
  function pairPoll(req, res) {
    prune();
    const secret = parseCookies(req.headers.cookie)[PAIR];
    const key = secret && hash(secret);
    const entry = key && pairing.get(key);
    if (!entry) return json(res, 200, { status: 'expired' });
    entry.asked = now();
    if (!entry.approved) return json(res, 200, { status: 'pending' });
    pairing.delete(key);
    const { token, device } = devices.add(entry.approved);
    log.info(`devices: tablet ${device.id} paired`);
    json(res, 200, { status: 'approved' }, {
      'Set-Cookie': [cookie(DEVICE, token, Math.floor(devices.ttlMs / 1000)), cookie(PAIR, '', 0)],
    });
  }

  /** A device's name as a person typed it: trimmed, at most 40 characters, never empty. */
  const deviceName = (body) => String((body && body.name) || '').trim().slice(0, 40);

  async function rename(req, res, id, who) {
    const label = deviceName(await readJson(req));
    if (!label) return json(res, 400, { error: 'name' });
    const device = devices.rename(id, label);
    if (device) log.info(`devices: tablet ${id} renamed by person ${opaqueSub(who.sub)}`);
    return device ? json(res, 200, { device }) : json(res, 404, { error: 'not found' });
  }

  /** Lets a device in. It keeps its access after this person signs out, so an old (or taken) session is not enough. */
  async function approve(req, res, who) {
    if (!signedInRecently(who, now())) return json(res, 403, { error: 'needs a recent sign-in (within 10 minutes)' });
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
    log.info(`devices: a device approved by person ${opaqueSub(who.sub)}`);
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
    if (req.method === 'DELETE' && m) {
      const gone = devices.revoke(m[1]);
      if (gone) log.info(`devices: tablet ${m[1]} removed by person ${opaqueSub(who.sub)}`);
      return json(res, gone ? 200 : 404, {}), true;
    }
    if (req.method === 'PATCH' && m) return rename(req, res, m[1], who).then(() => true);
    return json(res, 404, { error: 'not found' }), true;
  }

  // Someone who came in another way (the setting was changed since) signs in again.
  for (const s of sessions.forCheck()) if (!provider.owns(s.sub)) sessions.end(s.key);

  return {
    mode: provider.mode, handle, handleApi, session, foreign, recheck, sessionCount: () => sessions.count(),
    /** Starts the identity check every 15 minutes, where there is one. */
    start() {
      if (!provider.checks || checkTimer) return;
      checkTimer = setInterval(() => { recheck().catch((error) => log.warn(`identity check failed (${error.code || error.name})`)); }, IDENTITY_CHECK_MS);
      if (checkTimer.unref) checkTimer.unref();
    },
    stop() {
      clearInterval(checkTimer);
      checkTimer = null;
    },
  };
}
