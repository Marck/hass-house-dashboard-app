// Signing in with a Home Assistant account (AUTH_MODE=hass), for a house
// without an identity provider. The browser goes to Home Assistant's own login
// page (its password, its second factor) and comes back with a code, bound to
// this sign-in with PKCE. The backend exchanges it, asks once who that is and
// keeps only the user id, the name and the refresh token, sealed (auth.js).
//
// Every active Home Assistant account may sign in: each of them can already
// control the house there. An account that is removed, made inactive or whose
// token is revoked is signed out by the identity check.
//
// Built from the source of Home Assistant 2026.12.3 (components/auth) and
// tested against it. This API has no promise of stability for others.
import * as oauth from 'oauth4webapi';
import { SignInRefused, startsAs } from './signin.js';

export const HASS_TESTED = '2026.12.3';

/** No usable answer: Home Assistant is away or restarting, or something in between answered. */
class NoAnswer extends Error {
  constructor(message) {
    super(message);
    this.name = 'NoAnswer';
  }
}

/**
 * `base` and `url` are Home Assistant's HTTP and WebSocket address for the
 * backend and `token()` the dashboard's own token (haSettings), `loginUrl` its
 * address for a browser, `publicUrl` the dashboard's own.
 */
export function createHassLogin({ base, url, token, loginUrl, publicUrl, redirectUri, timeoutMs, fetch = globalThis.fetch, WebSocketImpl = globalThis.WebSocket }) {
  // Home Assistant has no client registration: the client is its own address, and the way back must be on it.
  const clientId = `${publicUrl.origin}/`;

  const post = (path, fields) => fetch(new URL(path, base), {
    method: 'POST', body: new URLSearchParams(fields), redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => { throw new NoAnswer('not reachable'); });

  /** Opens a WebSocket with a token; with a command, its result. Closed again at once. */
  const ask = (accessToken, type = null) => new Promise((done, failed) => {
    const socket = new WebSocketImpl(url);
    let timer = null;
    const end = (settle, value) => {
      clearTimeout(timer);
      settle(value);
      socket.close();
    };
    timer = setTimeout(() => end(failed, new NoAnswer('timeout')), timeoutMs);
    socket.addEventListener('error', () => end(failed, new NoAnswer('not reachable')));
    socket.addEventListener('close', () => end(failed, new NoAnswer('closed')));
    socket.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return end(failed, new NoAnswer('no JSON'));
      }
      if (msg.type === 'auth_required') return socket.send(JSON.stringify({ type: 'auth', access_token: accessToken }));
      if (msg.type === 'auth_invalid') return end(failed, new SignInRefused(400, 'token refused'));
      if (msg.type === 'auth_ok') return type ? socket.send(JSON.stringify({ id: 1, type })) : end(done, null);
      if (msg.type !== 'result' || msg.id !== 1) return undefined;
      return msg.success ? end(done, msg.result) : end(failed, new SignInRefused(400, 'who it was is refused'));
    });
  });

  // Home Assistant counts every refused code or token as a failed login from
  // this backend's address, and with ip_ban_enabled bans it after a few; a good
  // login resets the count. Anyone can send a wrong code, so: one at a time,
  // and after a refusal a login with the dashboard's own token.
  let last = Promise.resolve();
  function grant(fields) {
    const run = last.then(async () => {
      const res = await post('auth/token', { ...fields, client_id: clientId });
      const body = await res.json().catch(() => null);
      if (res.status === 200 && body && typeof body.access_token === 'string') return body;
      // A refusal is Home Assistant's own JSON. A ban, a proxy or a restart answers otherwise and signs nobody out.
      if (res.status < 400 || res.status >= 500 || !body || typeof body.error !== 'string') throw new NoAnswer('no usable answer');
      await ask(token()).catch(() => {});
      throw new SignInRefused(400, 'refused by Home Assistant');
    });
    last = run.catch(() => {});
    return run;
  }

  const revoke = (refresh) => post('auth/revoke', { token: refresh }).catch(() => {});

  return {
    mode: 'hass',
    checks: true,
    owns: (sub) => startsAs('hass', sub),
    unreachable: (error) => error instanceof NoAnswer,
    ready: async () => {},

    async begin(state) {
      const verifier = oauth.generateRandomCodeVerifier();
      const to = new URL('auth/authorize', loginUrl);
      to.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state,
        code_challenge: await oauth.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      }).toString();
      return { url: to, keep: { verifier } };
    },

    async finish(params, state, { verifier }) {
      const code = params.get('code');
      if (!code || code.length > 512) throw new SignInRefused(400, 'no code');
      const result = await grant({ grant_type: 'authorization_code', code, code_verifier: verifier });
      const refresh = result.refresh_token;
      if (typeof refresh !== 'string' || !refresh) throw new SignInRefused(503, 'no refresh token');
      try {
        const user = await ask(result.access_token, 'auth/current_user');
        if (!user || typeof user.id !== 'string' || !user.id) throw new SignInRefused(503, 'no user id');
        return { sub: `hass:${user.id}`, name: String(user.name || ''), refresh };
      } catch (error) {
        await revoke(refresh); // it would stay behind in the person's profile
        throw error;
      }
    },

    async renew(refresh) {
      await grant({ grant_type: 'refresh_token', refresh_token: refresh });
      return true;
    },

    revoke,
  };
}
