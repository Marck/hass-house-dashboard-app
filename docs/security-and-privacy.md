# Security and privacy

This repository is public. Treat everything in it, including history, issues, pull requests and CI logs, as published.

## Never in the repository

- Names of people, the household or its location.
- Real floor plans, photos, reference screenshots or network layouts.
- IP or MAC addresses, host names, real Home Assistant area or entity ids, raw registry or `ha-mcp` output.
- Tokens, passwords, API keys, cookies, kubeconfigs.
- An exported dashboard configuration (`dashboard-config*.json` is ignored by git).

Use synthetic labels and generated ids such as `room_01`, `area_01` and `dev_01`. If you are unsure whether something identifies the household, leave it out.

## What Phase 1 does

- It makes no requests to anything but its own backend. The page's Content-Security-Policy sets `connect-src 'self'` (`'none'` until Phase 2), allows scripts and styles from the same origin only, and forbids inline styles and scripts.
- All data is synthetic and lives in `app/frontend/js/fixtures/synthetic.js`.
- It stores two things in the browser's `localStorage`: the language and theme preference, and the dashboard configuration. The configuration holds the names you typed and the ids you linked. Without sign-in it stays in that browser and is sent nowhere. With sign-in (OIDC) the backend keeps the household's copy in `DATA_DIR/config.json` (mode 600) and the browser a cache; only a signed-in person may change it, a paired device reads it, and a save based on an older version is refused.
- It also stores the child lock settings of that device, separately. They are never part of an export. The PIN is kept as a short fingerprint, not as digits.
- The child lock is an accident guard for a wall tablet, not a security control: it runs in the browser and anyone who can open the browser's settings can remove it. Access control is the job of the login in front of the dashboard (Phase 3).
- `scripts/serve.py` can make the demo reachable on the internal network for device testing. Never serve a live backend that way.
- An export is a file with that same configuration. Keep it private.
- Names you type are escaped on output and capped in length. An imported file is validated as a whole before it replaces anything.

## Checks

`npm run privacy` (part of `scripts/verify.sh` and of CI) scans every file for IPv4 and MAC addresses, email addresses, access tokens, private keys, credential assignments, private host names and em dashes. It reports the file and line only, never the matched text.

Before every push:

1. Run `scripts/verify.sh`.
2. Read the diff once with the list above in mind. The script cannot recognize a name.
3. Check that screenshots, if any, show the demo data and no typed names.

CI does not print environment variables and has read-only repository permissions.

## From Phase 2 on

- The Home Assistant token is held by the backend only. The browser never receives it.
- The backend sends the browser normalized data, not raw payloads.
- Commands are allowlisted service calls.
- Logs contain no entity ids, names, tokens or identity headers.

## Audit 2026-11-23

Checked without reproducing any value. This summary follows the rule of plan section 7.4: it says what was checked and the result, not how a weakness worked. The detailed notes are kept outside the repository.

| Check | Result |
|---|---|
| Token in frontend code | Verified: no frontend file handles a token or the Home Assistant address |
| Token in API responses and the live stream | Verified after a fix on 2026-11-23 (#35): credential-bearing attributes are filtered, with a test |
| Person pictures (`/api/ha/avatar/<person>`) | Verified 2026-11-26: behind sign-in; only the path of the picture setting is used and always fetched from Home Assistant's own address, so the backend cannot be pointed at another host; `/local/` and `/api/image/serve/` paths only, raster images up to 1 MB, no SVG. The picture's address never reaches the browser. Tested, and checked against the real instance |
| Read-only entities | The lock is a household setting a signed-in person changes; today no command can be sent at all. Step 10 must enforce it in the backend, not only in the browser |
| Network map (`/api/ha/network`) | Verified 2026-11-25: built in the backend with opaque ids; a test asserts that no MAC, IP, host or Wi-Fi name reaches it, and the builder run against the real instance gave none |
| Network identifiers and locations in API responses and the live stream | Fixed on 2026-11-25: MAC and IP addresses, host names, vendor prefixes, access point and Wi-Fi names, calendar event locations, and all coordinates are filtered. People, trackers and zones send their name only, so a person is shown by zone (home, away or the zone's name). Not sent at all: an entity whose state is an address, a phone's geocoded location and its Wi-Fi name sensors. Tested with documentation addresses. A four-part version number looks like an IPv4 address and is dropped too; the dashboard shows none |
| Logs | Verified: the code logs error names and codes only; the running pod's log holds connection events only |
| Sessions and pairing | Verified: random ids stored hashed, `__Host-` cookies with `HttpOnly`, `Secure`, `SameSite=Lax`, short-lived pairing codes with a guess limit. A removed device's open stream ends at once since #35 |
| Public images | Verified: all 19 published versions scanned for credential files and token patterns (with a planted control); none found. Their environment sets demo mode only |
| Public images, v0.2.0 to v0.6.0 | Verified 2026-11-29: each release image pulled by its release commit and scanned layer by layer for credential files, tokens, private keys, credential assignments and long encoded values, with a planted control that was found. The application layer has no hit in any image, and no image setting names a secret. The base layer has 6 hits, all in npm's own files (its documentation of the `key` setting and two embedded WebAssembly modules), identical in the plain upstream Node image |
| Export and import | Verified: no credentials; the child lock is left out. An export identifies the household, so keep it private |
| Error messages | Verified: generic errors; startup errors name a setting, never its value |
| Git history, pull requests, CI | Verified: every commit on every branch, all pull request texts and comments, and all CI logs scanned; no credential. Two deliberate test values only (a labelled test token, a documentation address) |
| Personal and account references | Removed from the current documentation on 2026-11-23. Older commits and two pull request descriptions mentioned a private application's name; no credential, so history is not rewritten |
| Exposed credential to rotate | None found |

## People and pictures

The dashboard shows who is home, by zone (home, away or a zone's name), and a person's picture when Home Assistant has one. That is personal data, so:

- Both reach only signed-in people and paired devices. A paired device is a household tablet by design; removing it under Settings refuses its next request at once, including a picture.
- The browser never gets coordinates, the picture's address or an account id: people, trackers and zones send their name only, and a picture is served by the backend from Home Assistant's own address (`/local/` and `/api/image/serve/` paths, PNG, JPEG, WebP or GIF up to 1 MB).
- A picture response is `private, no-cache` with an ETag: no shared proxy keeps it, and the browser asks again on every use (a 304 when unchanged). Each ask passes the sign-in check, so a removed device stops showing a picture at once (tested).
- Pictures and presence are never logged and are not part of a configuration export or the diagnostics. Screenshots of a live dashboard show the household: keep them out of the repository, issues and pull requests (use the demo).
- Presence is derived from Home Assistant's own zones. The household chooses who the home screen shows (Settings, People; only a signed-in person can change it, a paired device cannot); a hidden person's state stays in the backend: it is never sent to a browser, not in the stream, a change or a removal, and the stream is sent again when the choice changes. The settings list a hidden person by their Home Assistant name so they can be shown again.

Only the domains the dashboard shows reach a browser, as states and in the registry (`STREAM_DOMAINS` in `app/backend/ha.js`: lights, switches, climate, media players, binary sensors, sensors, the sun and people); device trackers, zones, cameras, calendars and every other domain stay in the backend. Within those, the live-state filter is an allowlist (`ALLOWED_ATTR`): a state carries only the attributes the dashboard reads, so a new attribute in Home Assistant never reaches the browser by accident. A test fails when the frontend starts reading an attribute that is not listed. Checked on the real instance on 2026-11-29: 1097 states, no address, no picture address.

## Demo isolation

The demo cannot read Home Assistant. Verified 2026-11-23 with the public image, and kept true by a test (`tests/backend/demo.test.js`):

- With any `HASS_` or `HOME_ASSISTANT_` setting the backend refuses to start, before it opens any connection, even when a Home Assistant is reachable and the token is valid.
- In demo mode every Home Assistant path of the API answers 404 and `/api/info` says `demo`.
- The page may only connect to its own backend (`connect-src 'self'`), so a browser cannot reach Home Assistant either.
- There is no hosted public demo. The only deployment is the private, sign-in protected preview.

## Reporting a problem

If you find private data in this repository, do not open a public issue that repeats it. Contact the repository owner privately through GitHub.
