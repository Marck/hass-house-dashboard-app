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
- It stores two things in the browser's `localStorage`: the language and theme preference, and the dashboard configuration. The configuration holds the names you typed and the ids you linked. Without sign-in it stays in that browser and is sent nowhere. With sign-in (OIDC) the backend keeps the household's copy in `DATA_DIR/config.json` (mode 600) and the browser a cache, which it forgets on the first page it shows without a session (signed out, or the session ended); only a signed-in person may change it, a paired device reads it, and a save based on an older version is refused.
- It also stores the child lock settings of that device, separately. They are never part of an export. The PIN is kept as a short fingerprint, not as digits.
- And when the page was opened in the last 7 days, with which version, for Settings, Maintenance. What it measures there (opening, taps, switching, breaks) are times and counts in memory: never what was tapped or switched, and none of it is sent anywhere or exported.
- `sessionStorage` holds one note: the build a tab last reloaded for, and how often.
- The child lock is an accident guard for a screen everyone can reach, not a security control: it runs in the browser and anyone who can open the browser's settings can remove it. Access control is the job of the login in front of the dashboard (Phase 3). From step 10 a paired device's lock is kept by the backend, which also holds back private data (calendar events, who is home, the network) until the household PIN is entered (design: `docs/phase-2-architecture.md`, step 10).
- `scripts/serve.py` can make the demo reachable on the internal network for device testing. Never serve a live backend that way.
- An export is a file with that same configuration, not encrypted: names of floors, rooms and speakers, and Home Assistant ids of areas, entities, speakers, calendars and people, also hidden ones. Keep it private. A test lists its fields, so a new one is a decision.
- Names you type are escaped on output and capped in length. An imported file is validated as a whole before it replaces anything.

## Checks

`npm run privacy` (part of `scripts/verify.sh` and of CI) scans every file git has or would add for IPv4, IPv6 and MAC addresses, coordinate pairs, phone numbers, email addresses, access tokens, private keys, credential assignments, private host names and em dashes; `package-lock.json` for credentials only (it is generated). Documentation ranges, Kubernetes' own suffix and a coordinate pair near 0,0 are allowed, for tests. `node scripts/privacy-check.mjs --history` checks every line ever added on every branch the same way; run it before a release and after a history rewrite. It reports the file (or commit) and line only, never the matched text. A file type it cannot read (a picture, an archive) fails the check instead of being skipped. It cannot recognise names, street addresses, network names, calendar titles or real entity ids: those stay out because test data is synthetic, and by review. A pass is not proof that nothing identifying is in the repository.

Before every push:

1. Run `scripts/verify.sh`.
2. Read the diff once with the list above in mind. The script cannot recognize a name.
3. Check that screenshots, if any, show the demo data and no typed names.

CI does not print environment variables and has read-only repository permissions.

## From Phase 2 on

- The Home Assistant token is held by the backend only. The browser never receives it.
- The backend sends the browser normalized data, not raw payloads.
- Commands are allowlisted service calls, off unless `COMMANDS_ENABLED=true`, and then only for the entities in `COMMANDS_ENTITIES` (nothing listed: none).
- Logs contain no entity ids, names, tokens or identity headers.

### Sign-in with a Home Assistant account

Only with `AUTH_MODE=hass` (off by default and off in production). Read in the source of Home Assistant 2026.12.3 and tested against that version, running for real; other versions are not tested.

- People type their password on Home Assistant's own page. The dashboard never sees it, and no Home Assistant token reaches the browser: it gets the same `__Host-` session cookie as with OIDC.
- The code is used once, with a state value and PKCE, so a code taken from someone else's address bar is worth nothing.
- Kept on the server: Home Assistant's id of the person, the name for the settings screen, and the refresh token, sealed (AES-256-GCM) with a key made from the dashboard's own token.
- Every 15 minutes the backend asks Home Assistant whether the account may still sign in, and signs out whoever may not. When Home Assistant is away or gives any other answer, nobody is signed out, and signing in says that it does not answer.
- Signing out, here or everywhere, also ends the sign-in at Home Assistant.
- Home Assistant counts every refused code as a failed login of the dashboard's address, and with `ip_ban_enabled` blocks an address after a few. Someone sending made-up codes could so cut the dashboard off. After a refusal the backend logs in once with its own token, which sets that count to zero. Checked both ways: without it Home Assistant blocked the dashboard after 4 made-up codes, with it never.
- Every active account may sign in; there is no group. Choose OIDC with `OIDC_ACCESS_GROUP` to limit it.

## Audit 2026-11-23

Checked without reproducing any value. This summary follows the rule of plan section 7.4: it says what was checked and the result, not how a weakness worked. The detailed notes are kept outside the repository.

| Check | Result |
|---|---|
| Token in frontend code | Verified: no frontend file handles a token or the Home Assistant address |
| Token in API responses and the live stream | Verified after a fix on 2026-11-23 (#35): credential-bearing attributes are filtered, with a test |
| Person pictures (`/api/ha/avatar/<person>`) | Verified 2026-11-26: behind sign-in; only the path of the picture setting is used and always fetched from Home Assistant's own address, so the backend cannot be pointed at another host; `/local/` and `/api/image/serve/` paths only, raster images up to 1 MB, no SVG. The picture's address never reaches the browser. Tested, and checked against the real instance |
| Covers of songs (`/api/ha/cover/<media player>`) | Since v0.42.0. For everyone who gets that player's state, which has the title already. The cover is always fetched from Home Assistant's own address, raster images up to 2 MB, no SVG, redirects refused. Its address, which is on the internet or holds the player's access token, never reaches the browser: the state only has a mark that changes with it. None for a hidden player or for a photo shown on a TV. Tested with a fake Home Assistant |
| Read-only entities | The lock is a household setting a signed-in person changes. The backend refuses a command to such an entity (since step 10), whatever the browser does |
| Calendars (`/api/ha/calendars`, `/api/ha/calendar`) | Built 2026-12-06: behind sign-in; only calendar ids Home Assistant has and the household chose are read, with a GET to Home Assistant's own address (redirects refused), one week from one week back to four ahead, at most 10 calendars. The browser gets calendar, times and title only; a title starting with 🔒 never leaves the backend. Tested with a fake Home Assistant; not yet checked against the real calendar |
| Waste (`/api/ha/waste`) | Since v0.35.0. The one calendar that is not private: every signed-in person and paired device gets the date and title of its all-day events this week, nothing of any other calendar. The household chooses which one, or none; the settings say who sees it. A title starting with 🔒 never leaves the backend |
| Weather (`/api/ha/forecast`) | Since v0.36.0. Every signed-in person and paired device gets the hours and days ahead and the credit line of the source. The name of the weather entity, often the town, never leaves the backend |
| A day of the air (`/api/ha/history`) | Since v0.38.0. Only for sensors of temperature, humidity and CO2 that the caller gets the state of already, six in one question, kept for five minutes. CO2 tells when somebody was in a room, so a paired device gets its day only while the household view is open |
| Costs per day and month (`/api/ha/costs`) | Since v0.40.0. For the same callers as the energy screen, which shows today's already. A request chooses one of three spans and nothing else; which statistics are read comes from the Energy settings and the household's own choices. Since v0.41.0 a caller gets only those of entities it gets the state of |
| Earlier settings (`/api/config/history`) | Since v0.39.0. Only a signed-in person sees when they changed and puts one back. They hold what the settings hold, so they are kept beside them on the server, the last 15, readable by the backend only |
| States while Home Assistant is away | Since v0.39.0 the backend hands out its last known states, with the time they are from, through the same filter per caller as the live ones. Not when Home Assistant refuses the token: then nothing is handed out. They are in its memory only and gone after a restart |
| The page for when the server is away | Since v0.39.0. A service worker (`sw.js`) keeps three files in the browser, the same for everyone and with nothing of the house in them. It answers only when the dashboard itself is opened and the server does not; every other request passes it by |
| List helpers (`/api/ha/helpers`) | Since v0.36.0. Only a signed-in person gets the ids and names, to choose an appliance from. The state of a helper goes to browsers only when the household chose it or its id names an appliance |
| On/off helpers and events | Since v0.37.0 `/api/ha/helpers` also names the on/off helpers (`input_boolean`) and events, to a signed-in person only. A browser gets the state of a helper only when a person chose it in the settings; then every device shows it, and a paired device changes it only behind the household PIN. An event goes out when Home Assistant calls it a doorbell or a person chose it as one, with its time and kind only |
| Doorbell | Since v0.37.0. What sits on the same device as a camera is as private as that camera, so a paired device shows a ring and the picture only when a person made that camera visible to guests |
| Favourites (radio stations) | Since v0.37.0. Only a person adds one. The address is checked by the backend (http, https or Home Assistant's own `media-source://`), a browser sends the favourite's id and never an address, and a paired device gets the name without the address, which can hold somebody's password. Home Assistant opens the address of a playlist itself, so add only stations you trust |
| Parcels | Since v0.36.0 how many are on their way or wait to be collected, and when the next one comes. The sensor of one single parcel is never sent: its name is the tracking code |
| Network map (`/api/ha/network`) | Verified 2026-11-25: built in the backend with opaque ids; a test asserts that no MAC, IP, host or Wi-Fi name reaches it, and the builder run against the real instance gave none |
| Network identifiers and locations in API responses and the live stream | Fixed on 2026-11-25: MAC and IP addresses, host names, vendor prefixes, access point and Wi-Fi names, calendar event locations, and all coordinates are filtered. People, trackers and zones send their name only, so a person is shown by zone (home, away or the zone's name). Not sent at all: an entity whose state is or contains an address (also inside a sentence or a URL), a coordinate pair or something shaped like a token (since 2026-12-21), a phone's geocoded location and its Wi-Fi name sensors; an allowed attribute with such a value is dropped. Tested with documentation addresses. A four-part version number looks like an IPv4 address and is dropped too; the dashboard shows none |
| Logs | Verified: error names and codes, connection events, one line per command, and since v0.34.5 one when someone signs in or out, changes a device or saves the settings. A person and a device are an opaque id there; never a name, an address, an entity id or a value |
| Sessions and pairing | Verified: random ids stored hashed, `__Host-` cookies with `HttpOnly`, `Secure`, `SameSite=Lax`, short-lived pairing codes with a guess limit. A removed device's open stream ends at once since #35 |
| Public images | Verified: all 19 published versions scanned for credential files and token patterns (with a planted control); none found. Their environment sets demo mode only |
| Public images, v0.2.0 to v0.6.0 | Verified 2026-11-29: each release image pulled by its release commit and scanned layer by layer for credential files, tokens, private keys, credential assignments and long encoded values, with a planted control that was found. The application layer has no hit in any image, and no image setting names a secret. The base layer has 6 hits, all in npm's own files (its documentation of the `key` setting and two embedded WebAssembly modules), identical in the plain upstream Node image |
| Export and import | Verified: no credentials; the child lock is left out. An export identifies the household, so keep it private |
| Error messages | Verified: generic errors; startup errors name a setting, never its value |
| Git history, pull requests, CI | Verified: every commit on every branch, all pull request texts and comments, and all CI logs scanned; no credential. Two deliberate test values only (a labelled test token, a documentation address). Again on 2026-12-31, also for addresses, host, network and device names, entity ids, names of people and amounts: none |
| Personal and account references | Removed from the current documentation on 2026-11-23. Older commits and two pull request descriptions mentioned a private application's name; no credential, so history is not rewritten |
| Exposed credential to rotate | None found |

## Security control status, 2026-12-01

One column per label, so no cell mixes two statuses: Implemented, Automated-tested, Verified in preview (checked on the running preview), Verified on physical device. A cell says Yes, Not yet verified, Requires owner approval, or n/a when the check does not apply. An automated test is never deployment-level proof; the security review (plan, section 7.4) is.

Checked again in production on 2026-12-25, from outside and as a paired device: 20 pairs of API path and method all answer 401 without a session; the sign-in redirect and its cookie are as below; what a tablet receives holds no address, coordinate, account id, picture address or token; it stores only its setup state, when it last reached the backend and the build it last reloaded for. Not tried in production, only in the tests: writes by a tablet, removing a device, the limit on live streams.

Reviewed again on 2026-12-31. The code, by hand and with Semgrep; every text and every id from Home Assistant made hostile (HTML in it), on every screen, as a person and as a paired device: nothing is injected; about 900 malformed requests: none stops the backend, reveals an error or gets further than it should. In production, read-only and from outside: 34 API requests answer 401 without a session, with made-up cookies and with headers that claim a user; every answer carries the headers; no answer to another site; TLS 1.2 and 1.3 only. From the pod: only Home Assistant's API port and the cluster's DNS open. What the review changed is in v0.34.5 (plan, "Released").

| Area | Control | Implemented | Automated-tested | Verified in preview | Verified on physical device |
|---|---|---|---|---|---|
| Data minimisation | Only the shown domains reach a browser (states and registry); hidden people stay in the backend; nothing of them in changes, removals, pictures or logs | Yes | Yes | Yes | n/a |
|  | Entities hidden in Home Assistant stay in the backend too (their states since 2026-12-21, their names since 2026-12-26, calendars since v0.34.5), except people, the calendars the household chose and the sensors the Energy settings or the household's mappings name | Yes | Yes | Yes | n/a |
|  | Attribute allowlist per domain; no coordinates, addresses, account ids, Wi-Fi names or picture addresses in browser responses | Yes | Yes | Yes | n/a |
| Credential | Token only in the backend's mounted Secret; never in a page, browser storage, an API response, a log or an error; no raw Home Assistant response | Yes | Yes | Yes | n/a |
|  | Missing or empty settings stop the backend with the setting's name, not its value; a refused token is retried every 5 minutes | Yes | Yes | Not yet verified | n/a |
|  | The dashboard's own non-admin user and token; the old one unused | Yes | n/a | Yes | n/a |
|  | Rotation procedure (new token, resealed); revocation check optional by the owner's decision | Yes | n/a | Not yet verified | n/a |
|  | Read commands only, except the one service caller that commands.js holds, used only with commands on (the backend is the authorization boundary) | Yes | Yes | Not yet verified | n/a |
|  | Plain http (and so an unencrypted token) only to a host inside the cluster or on a private address; anything else needs https | Yes | Yes | n/a | n/a |
| Sign-in and sessions | OIDC code flow with PKCE, state, nonce, fixed redirect address | Yes | Yes | Yes | n/a |
|  | `__Host-` cookies, `HttpOnly`, `Secure`, `SameSite=Lax`; random session ids stored hashed; no session token in browser storage | Yes | Yes | Yes | Not yet verified |
|  | Signing out gives the refresh token back at the identity provider, if it takes one (since v0.34.5), or at Home Assistant | Yes | Yes | Not yet verified | n/a |
|  | Safari 15 sessions survive closing Safari and a restart | Yes | n/a | n/a | Not yet verified |
| Authorization | A matrix of every API route against no session, a paired device and a person; a check fails when a new route is not in it | Yes | Yes | Yes (no session, paired device) | n/a |
|  | A sign-in under way is kept by the browser that started it, in a sealed cookie (AES-256-GCM, ten minutes, used once), so the number of them has no limit to run into | Yes | Yes | n/a | n/a |
|  | Signed out, a browser forgets its copy of the configuration, and the back button shows no page of before but the sign-in page (seen in Safari on a simulated phone, 2026-12-26) | Yes | Yes (the copy) | n/a | Not yet verified |
| Pairing | Short-lived codes, a guess limit, at most 100 devices pairing at once, and one that is waiting keeps its place; a device cannot pair or remove devices; letting one in asks for a sign-in in the last 10 minutes | Yes | Yes | Not yet verified | Not yet verified |
|  | Removing a device refuses its next request, ends its stream and stops its pictures; its lock settings, rights and PIN hashes are deleted | Yes | Yes | Not yet verified | Not yet verified |
| Lock | After 20 wrong tries the PINs are off; a tablet that unlocks with its PIN then stays locked until a person sets a new one | Yes | Yes | Not yet verified | Not yet verified |
| Lost or stolen device | A device session ends after 3 days without use (a tablet in use renews it) | Yes | Yes | Not yet verified | Not yet verified |
|  | A paired device keeps no household data at rest (only its language, theme, child lock and setup state, and since v0.39.0 the page for when the server is away) | Yes | Not yet verified | Yes | Not yet verified |
|  | It wipes what it keeps once it has not reached its backend for 3 days, or its session was removed or expired (checked when it opens and every 15 minutes while open) | Yes | Yes (the rule) | Not yet verified | Not yet verified |
|  | A person removes every device at once (two taps); each wipes itself when it next reaches home | Yes | Yes | Not yet verified | Not yet verified |
| Pictures | Home Assistant paths only, fetched from Home Assistant's own address, no redirects, raster up to 1 MB, odd encodings refused, sign-in on every request | Yes | Yes | Yes | n/a |
| Demo isolation | The public image runs as a demo and refuses Home Assistant settings, even with a reachable Home Assistant and a valid token | Yes | Yes | n/a | n/a |
| Robustness | Size limits on requests and on what Home Assistant answers (pictures, camera images, calendars), counted while reading; reconnect backoff, bounded registry reloads | Yes | Yes | Not yet verified | n/a |
|  | At most 20 live streams: boundary, concurrent opens, slots freed on close; a browser that stops reading is let go | Yes | Yes | Not yet verified | n/a |
|  | Read-command timeouts: a stuck command fails, nothing is left waiting, the connection resets and comes back | Yes | Yes | Not yet verified | n/a |
|  | Memory and stability over long sessions | Yes | n/a | Yes | Not yet verified |
| Network isolation | Network policies exist in the chart | Yes | n/a | Yes | n/a |
|  | Their configuration matches the design (shown by the traffic they allow and refuse) | Yes | n/a | Yes | n/a |
|  | The cluster enforces them inside the cluster: the dashboard reaches only DNS, the identity provider and Home Assistant's API; an unrelated workload reaches neither the dashboard nor Home Assistant's API (test pods, 2026-12-03, approved by the owner; report kept private) | Yes | n/a | Yes | n/a |
|  | Pod Security `restricted` is enforced in the dashboard's namespace (a probe without a seccomp profile was refused at admission) | Yes | n/a | Yes | n/a |
|  | LAN and VPN only; Home Assistant's API not public: refused from mobile data without VPN, open with VPN and on the LAN (owner's phone, 2026-12-03); no route through an in-cluster public tunnel serves either host (such a route would bypass the LAN restriction; none may be added without a review) | Yes | n/a | Yes | n/a |
|  | No browser traffic to Home Assistant (`connect-src 'self'`) | Yes | n/a | Yes | n/a |
|  | No other site can load a picture or script from the dashboard, and the page asks for no camera, microphone or location (response headers) | Yes | Yes | Not yet verified | n/a |
|  | A backend without sign-in shows live data only on its own machine, by the name localhost | Yes | Yes | n/a | n/a |
| Supply chain | Privacy check on every verify; history, CI logs and pull requests scanned (2026-11-23) | Yes | Yes | n/a | n/a |
|  | Every published image scanned for credentials (2026-11-23; v0.2.0 to v0.6.0 on 2026-11-29) | Yes | n/a | n/a | n/a |
|  | Every pull request: `npm audit` (fails on high) and an image build that must answer its health check | Yes | Yes | n/a | n/a |
|  | Every published image: an SBOM (attached to the release) and a scan of both architectures (the shared `Marck/actions/scan-image`; amd64 only before it) failing on a critical finding that has a fix, plus the dependency audit; since 2026-12-21 both run on an unpublished candidate, and only the scanned archive is pushed (commit tag, then channel tag) | Yes | Yes | n/a | n/a |
|  | Every Saturday: `check.yml` scans the published `stable` image for high and critical findings that have a fix, and keeps an issue open while there are any (since 2026-12-25) | Yes | Yes (ran on its schedule, 2026-12-26) | n/a | n/a |
|  | Installing never runs a package's own scripts (`.npmrc`); an update of the sign-in library, the only package in production, waits for a person | Yes | n/a | n/a | n/a |
|  | Runtime image without package managers and without the system OpenSSL (residual findings below) | Yes | Yes | Yes | n/a |
| Commands | Built (step 10): allowlisted, confirmed, per tablet rights; off unless `COMMANDS_ENABLED=true`; on in production since 2026-12-24 | Yes | Yes | n/a | n/a |

### Residual image findings, 2026-12-26

None known. The findings accepted on 2026-12-03 are fixed, checked in the running production image:

| Where | Identifier | Fixed in | Production runs |
|---|---|---|---|
| Node's bundled OpenSSL (inside the `node` binary, not seen by image scanners) | CVE-2026-84786, CVE-2026-107493, CVE-2026-107494, CVE-2026-121482, CVE-2026-124709 | OpenSSL 3.5.10 | 3.5.10, with Node 26.15.1 |
| busybox (Alpine package) | CVE-2025-60876 | 1.38.0-r11 | 1.38.0-r13 |

This document rated the five OpenSSL findings high until 2026-12-26. OpenSSL's own release notes for 3.5.10 rate the most severe of them low.

The system OpenSSL packages are not in the image, nor the two programs that linked them (`apk` and busybox's `ssl_client`); Node uses its bundled copy and its bundled CA certificates. A new Node base image arrives through Renovate. The scan on every release fails on a critical finding that has a fix; one without a fix is only listed in the run's summary, and the bundled OpenSSL has to be looked up by hand (`node -p process.versions.openssl`).

## People and pictures

The dashboard shows who is home, by zone (home, away or a zone's name), and a person's picture when Home Assistant has one. That is personal data, so:

- Both reach only signed-in people and paired devices. A paired device is a screen for the household by design; removing it under Settings refuses its next request at once, including a picture.
- The browser never gets coordinates, the picture's address or an account id: people, trackers and zones send their name only, and a picture is served by the backend from Home Assistant's own address (`/local/` and `/api/image/serve/` paths, PNG, JPEG, WebP or GIF up to 1 MB).
- A picture response is `private, no-cache` with an ETag: no shared proxy keeps it, and the browser asks again on every use (a 304 when unchanged). Each ask passes the sign-in check, so a removed device stops showing a picture at once (tested).
- Pictures and presence are never logged and are not part of a configuration export or the diagnostics. Screenshots of a live dashboard show the household: keep them out of the repository, issues and pull requests (use the demo).
- Presence is derived from Home Assistant's own zones. The household chooses who the home screen shows (Settings, People; only a signed-in person can change it, a paired device cannot); a hidden person's state stays in the backend: it is never sent to a browser, not in the stream, a change or a removal, and the stream is sent again when the choice changes. The settings list a hidden person by their Home Assistant name so they can be shown again.

Only the domains the dashboard shows reach a browser, as states and in the registry (`STREAM_DOMAINS` in `app/backend/ha.js`: lights, switches, climate, media players, binary sensors, sensors, the sun, people, cameras (their state only) and scenes (their name only: a scene's state is when it last ran, so that is replaced by whether it can be started), scripts (their name and whether one runs now, not when it last ran) and the weather (its word, temperature and unit only: the name is often that of the town)); number helpers only when their unit is an amount of money or a price (since v0.33.0, for the costs card; every device that shows it reckons with them, and the registry names none); list helpers, on/off helpers and events only when the household uses them (see the table above); device trackers, zones, calendars, all other helpers and every other domain stay in the backend. Within those, the live-state filter is an allowlist (`ALLOWED_ATTR`): a state carries only the attributes the dashboard reads, so a new attribute in Home Assistant never reaches the browser by accident. A test fails when the frontend starts reading an attribute that is not listed. Checked on the real instance on 2026-11-29: 1097 states, no address, no picture address.

### What a guest sees on a paired device

A paired device without an open household window is made to stand where guests use it (owner, 2026-12-24). The backend decides, in the states, the stream, the registry and the configuration:

- Scripts: a paired device learns only of the ones a person made a button of, not even the names of the others; behind the household PIN it sees all. A script can do anything in Home Assistant, also what the dashboard has no command for, so choosing one is a decision to trust everyone with the household PIN with it. The settings say so.
- Behind the household PIN: calendar events, who is home, everything on the Network tab, cameras with their pictures, alarm panels and locks. What sits on the same Home Assistant device as a camera, alarm panel or lock goes with it (detections, recording and privacy switches, its indicator light, who opened it), except temperature and humidity.
- Never on a tablet: the list of paired devices, with or without the PIN.
- Visible: lights, climate, music, energy (with the costs, unless the household hides that card), motion of separate motion sensors, and the names of rooms and devices.
- A signed-in person can show a camera, alarm panel or lock to guests in the room settings ("Visible to guests"); what belongs to it comes along.
- A room's own list of added and left out entities reaches a tablet without the ones it may not see.
- What a thing is (a lock, a temperature) is read from the device class in its state, since v0.37.0: Home Assistant's list of entities does not have it, and an entity made in YAML need not be in that list.
- The leaving sheet turns off what it lists with the everyday commands, so an unlocked device can use it without the household PIN: the lamps by name, at most 30 per command, never a read-only one. "All lights off" in one command keeps asking for that PIN.
- What a tablet may not see it cannot switch either.

## Demo isolation

The demo cannot read Home Assistant. Verified 2026-11-23 with the public image, and kept true by a test (`tests/backend/demo.test.js`):

- With any `HASS_` or `HOME_ASSISTANT_` setting the backend refuses to start, before it opens any connection, even when a Home Assistant is reachable and the token is valid.
- In demo mode every Home Assistant path of the API answers 404 and `/api/info` says `demo`.
- The page may only connect to its own backend (`connect-src 'self'`), so a browser cannot reach Home Assistant either.
- There is no hosted public demo. The only deployment is the private, sign-in protected preview.

## Reporting a problem

If you find private data in this repository, do not open a public issue that repeats it. Contact the repository owner privately through GitHub.
