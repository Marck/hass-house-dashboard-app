// What the ways to sign in (oidc.js, hass-login.js) share. Each one offers:
// `begin(state)` the address to send the browser to and what to keep until it
// is back, `finish(params, state, keep)` who that was, `renew(token, sub,
// rotated)` whether that person may still come in, and `owns(sub)` its own people.

/** A sign-in that was answered with no. The message goes to the log only and never carries a value. */
export class SignInRefused extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'SignInRefused';
    this.status = status;
  }
}

/** Home Assistant's people are kept as `hass:<user id>`, so that they are never taken for the identity provider's. */
export const startsAs = (kind, sub) => String(sub).startsWith(`${kind}:`);
