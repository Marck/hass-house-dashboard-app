// Signing in at an identity provider with OpenID Connect (AUTH_MODE=oidc):
// authorization code flow with PKCE and a nonce. With an access group set
// (OIDC_ACCESS_GROUP) a refresh token is asked for, and `renew` reads the
// person's groups from userinfo. auth.js keeps the sessions and the state.
import * as oauth from 'oauth4webapi';
import { SignInRefused, startsAs } from './signin.js';

/** True when the provider was not reached or failed itself, as opposed to answering with a refusal. */
const unreachable = (error) => {
  if (error instanceof oauth.ResponseBodyError || error instanceof oauth.WWWAuthenticateChallengeError) return error.status >= 500;
  if (error instanceof oauth.OperationProcessingError) return Boolean(error.cause && error.cause instanceof Response && error.cause.status >= 500);
  return error instanceof TypeError || ['TimeoutError', 'AbortError'].includes(error && error.name);
};

export function createOidc({ issuer, clientId, clientSecret, redirectUri, accessGroup = null, insecure = false, timeoutMs }) {
  const client = { client_id: clientId };
  const clientAuth = oauth.ClientSecretBasic(clientSecret);
  const options = { signal: () => AbortSignal.timeout(timeoutMs), ...(insecure ? { [oauth.allowInsecureRequests]: true } : {}) };
  let server = null;

  /** The provider's addresses, read once. */
  async function ready() {
    if (!server) server = await oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer, { ...options, algorithm: 'oidc' }));
    return server;
  }

  /** Gives a refresh token back at sign-out, where the provider can take it (RFC 7009). The session here is over either way. */
  async function revoke(token) {
    try {
      const as = await ready();
      if (!as.revocation_endpoint) return;
      await oauth.processRevocationResponse(await oauth.revocationRequest(as, client, clientAuth, token, { ...options, additionalParameters: { token_type_hint: 'refresh_token' } }));
    } catch {
      // Not reachable or refused: the token expires there by itself, and nothing here holds it any more.
    }
  }

  const inGroup = async (as, sub, accessToken) => {
    const info = await oauth.processUserInfoResponse(as, client, sub, await oauth.userInfoRequest(as, client, accessToken, options));
    return Array.isArray(info.groups) && info.groups.includes(accessGroup);
  };

  return {
    mode: 'oidc',
    checks: Boolean(accessGroup),
    owns: (sub) => !startsAs('hass', sub),
    unreachable,
    ready,

    async begin(state) {
      const as = await ready();
      const nonce = oauth.generateRandomNonce();
      const verifier = oauth.generateRandomCodeVerifier();
      const url = new URL(as.authorization_endpoint);
      url.search = new URLSearchParams({
        // offline_access: a refresh token for the identity check (only kept with an access group).
        response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: accessGroup ? 'openid profile offline_access' : 'openid profile',
        state, nonce, code_challenge: await oauth.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      }).toString();
      return { url, keep: { nonce, verifier } };
    },

    async finish(params, state, { nonce, verifier }) {
      const as = await ready();
      const valid = oauth.validateAuthResponse(as, client, params, state);
      const response = await oauth.authorizationCodeGrantRequest(as, client, clientAuth, valid, redirectUri, verifier, options);
      const result = await oauth.processAuthorizationCodeResponse(as, client, response, { expectedNonce: nonce, requireIdToken: true });
      const claims = oauth.getValidatedIdTokenClaims(result);
      const who = { sub: claims.sub, name: String(claims.name || claims.preferred_username || ''), refresh: null };
      if (!accessGroup) return who;
      // Without a refresh token the identity check could not run: refused rather than unchecked.
      if (!result.refresh_token) throw new SignInRefused(503, 'no refresh token; the identity provider must allow offline_access and the refresh_token grant');
      // The provider's own policy should already refuse anyone else; checked here as well, as the identity check does.
      if (!await inGroup(as, claims.sub, result.access_token)) {
        await revoke(result.refresh_token);
        throw new SignInRefused(403, 'refused, not in the access group');
      }
      return { ...who, refresh: result.refresh_token };
    },

    async renew(token, sub, rotated) {
      const as = await ready();
      const result = await oauth.processRefreshTokenResponse(as, client, await oauth.refreshTokenGrantRequest(as, client, clientAuth, token, options));
      if (result.refresh_token) rotated(result.refresh_token);
      return inGroup(as, sub, result.access_token);
    },

    revoke,
  };
}
