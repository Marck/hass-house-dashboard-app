# Phase 2 architecture and breakdown

Status: approved 2026-11-17. The owner gave the go for Phase 2 and decided: OIDC sign-in (A5), a Node backend (A1), device sessions that end after 3 days without use (30 days until 2026-12-04) (A7), and the Home Assistant account as the local sign-in instead of the dashboard's own accounts (A6). Step status: the milestone tracker in the project plan, section 11.

## Decisions

| # | Decision | Proposal | Why |
|---|---|---|---|
| A1 | Backend | One small Node service, one replica, as few dependencies as possible (step 1 has none) | Home Assistant's official WebSocket client supports Node; the backend reuses the frontend's configuration checks instead of a second copy; one toolchain for code and tests |
| A2 | Frontend | Stays the zero-dependency ES2021 frontend, served by the backend | Safari 15 already works; no build step to break it |
| A3 | Home Assistant access | A long-lived token of a dedicated, non-admin Home Assistant user for the dashboard alone, read by the backend from a Secret. Never shared with another application, never sent to the browser. Current state: the preview uses the dashboard's own user and token since 2026-11-27 (sealed from a file, never shown; checked in the cluster that the mounted token differs from the other application's and that the dashboard connects). | Requirement 2.1; one credential per application can be revoked without breaking the other |
| A4 | What may be controlled | An allow-list in the backend: per entity domain, the services the dashboard offers. Everything else is refused before it reaches Home Assistant | Home Assistant gives a non-admin user the same service access as an admin; it has no per-entity permissions in its UI (to verify against the running version). So the backend is the only place to limit commands |
| A5 | Sign-in | OIDC against the identity provider, done by the backend, instead of forward-auth at the ingress | See "Authentication" below: with forward-auth in front, a paired tablet would still need an identity provider session, which is the problem pairing exists to solve |
| A6 | Second sign-in mode | Home Assistant account, for installations without an identity provider | The first-run setup offers it; no password store of our own |
| A7 | Tablet | Device pairing, with its own session that ends after 3 days without use (30 days until 2026-12-04) | Safari 15 login and session length, seen 2026-11-16 |
| A8 | Namespace | Its own namespace, as the preview. Runs this way since 2026-11-18; confirmed by the owner 2026-11-23 (see Network architecture) | Verified: Home Assistant does not use host networking, so a policy on its namespace protects it; the cluster enforces NetworkPolicy (checked 2026-11-01, connection refused without an allow rule); the Home Assistant chart already admits named namespaces one by one |
| A9 | Speaker groups | Members configured by the user, as in the mock | Home Assistant does not expose Cast group members; inferring them would be a guess |
| A10 | Storage | JSON files with atomic replace on a small volume, single replica | A configuration, a few sessions and paired devices; no database needed. SQLite on network storage is avoided (file locking) |

## Environments

Checked 2026-11-23: the code, the chart on the Helm repository's main branch, and the running deployment (read-only).

| | Local demo | Local live | Cluster preview | Production |
|---|---|---|---|---|
| Exists | Yes, on demand | Yes, on demand | Yes, since 2026-11-16 | No |
| Data | Synthetic, in the frontend | Live Home Assistant, read-only | Live Home Assistant, read-only (since 2026-11-18) | Live, with commands |
| Backend runs | Developer's machine (`node app/backend/main.js` or `scripts/serve.py`) | Developer's machine, loopback only | Its own namespace in the cluster | Its own namespace (A8) |
| Home Assistant credential | None; the backend refuses to start with any Home Assistant setting | Token file outside the repository | Sealed Secret in the dashboard namespace, mounted as a file | Sealed Secret |
| Sign-in | None | None; refused unless it listens on loopback | OIDC, plus pairing | OIDC or Home Assistant account, plus pairing |
| Reachable from | The machine, or the LAN with `serve.py` | The machine only | LAN and VPN only: not published outside the LAN, and an IP allow-list on its route | To be approved |
| Commands | Simulated | None | None (no service call exists in the code) | Step 10, after approval |

Terms, used the same way in every document:

- **Demo:** the backend in demo mode, locally or from the public image. Synthetic data only.
- **Preview:** the one cluster deployment. Live and read-only since 2026-11-18, behind sign-in. It is not a demo.

What this means:

- **There is no public hosted demo.** The public artifacts are this repository and the image. The image starts in demo mode by default.
- **The image is the same for demo and live.** It contains the read-only Home Assistant client; the mode is chosen at startup. A demo cannot reach Home Assistant because the backend refuses to start with any `HASS_` or `HOME_ASSISTANT_` setting (tested), and without a token and a network path there is nothing to connect with. Anyone running the public image would need their own token and network access to a Home Assistant to get live data. Proof and test: `docs/security-and-privacy.md`, Demo isolation.
- **Development and production share one Home Assistant.** There is no separate development instance. Local live runs read the same house, read-only. Separation is by token and by the backend's read-only command list, not by instance.
- **The cluster preview is the live environment.** It is not a demo any more, and it is not production: it has no commands and no production approval.
- The preview uses the dashboard's own non-admin token since 2026-11-27 (A3).

## Authentication

Until 2026-11-17 the dashboard was behind forward-auth: the ingress controller asked the identity provider before every request. That suits a browser, but a tablet with a pairing session would still be stopped at the ingress when its identity provider session ends (when Safari closes, by default). Pairing only helps if the dashboard decides who gets in.

Proposal:

- **People:** the backend sends them to the identity provider with OIDC (authorization code with PKCE), then sets its own session cookie. The identity provider's simplified login page works on Safari 15 (2026-11-16).
- **Tablet:** the tablet shows a code valid for 5 minutes. A signed-in person approves it, naming the device. The tablet gets a device session that ends after 3 days without use (a tablet in use renews it all the time and is never asked to pair again), listed and revocable under Settings. A lost or stolen tablet: a paired device keeps no household data at rest, wipes what it keeps (preferences, child lock) once it has not reached its backend for 3 days or learns its session is gone, and a person can remove all devices at once.
- **Cookies:** `HttpOnly`, `Secure`, `SameSite=Lax`, set by the server with `Max-Age`. Session ids are random, stored hashed. A device session can control what the allow-list permits, not change settings or approve other devices.
- **Lifetimes are separate:** the identity provider's session, the dashboard's person session (renewed by use; it ends after 7 days without use and 30 days after sign-in, and survives a restart) and the device session are independent; ending one does not end the others, except that revoking a device ends its session at once.
- **Home Assistant account mode:** the backend uses Home Assistant's own login flow and keeps nothing but the user id.

To verify on the iPad Air 2 before relying on it: that a server-set cookie survives closing Safari and restarting the tablet, and still works after more than 7 days in use (Safari's tracking prevention limits some storage to 7 days; it should not apply to a first-party `HttpOnly` cookie, but that is to be measured, not assumed). Whether Home Assistant's login page renders on Safari 15 is also unverified.

## Network architecture

The one authoritative decision, confirmed by the owner on 2026-11-23. It describes what runs since 2026-11-18.

| Item | Decision |
|---|---|
| Backend namespace | Its own namespace, default-deny (A8) |
| Frontend namespace | The same pod: the backend serves the frontend. No separate frontend workload |
| Home Assistant access | Backend to the Home Assistant Service's cluster DNS name on the API port, WebSocket, cluster-internal only. The browser never talks to Home Assistant |
| Ingress | Ingress controller to the backend port; uptime monitor to `/healthz`. Everything else denied |
| Egress | DNS; the identity provider; the Home Assistant namespace on the API port. Everything else denied |
| Home Assistant side | Its namespace admits the dashboard namespace on the API port only |
| DNS | Cluster DNS for the Home Assistant Service and the identity provider. The dashboard's host name exists only on the LAN's DNS |
| Host networking | Home Assistant does not use host networking (checked 2026-11-17 and again 2026-11-23 on the running pod), so a NetworkPolicy on its namespace does protect it |

Why its own namespace and not Home Assistant's: every application gets its own default-deny namespace. Inside Home Assistant's namespace the dashboard would share that namespace's rules; in its own namespace it reaches one port, by an explicit rule on both sides.

Verified 2026-11-23: the policies above in the chart; host networking off; the dashboard is not published outside the LAN. Reported, not re-verified: that the cluster enforces NetworkPolicy (checked 2026-11-01; proving it needs a test pod, which is a cluster change and part of the security review, plan 7.4).

Done 2026-11-23: an IP allow-list for the LAN and VPN on the dashboard's route, so the restriction does not rest on DNS alone. That it holds for traffic from outside is checked in the security review (plan 7.4).

The backend never takes a URL from a request to connect to. It has no proxy endpoint, so it cannot be used as a way into the internal network. Trust boundaries: the browser trusts nothing it is sent beyond display data; the backend trusts the browser only after a valid session; Home Assistant trusts the backend's token, limited by A4.

## Breakdown

Each step is one or a few small pull requests, merged only with green checks, and ends with something the owner can try. Status per step is in the project plan's milestone tracker (section 11), not here.

1. **Backend skeleton:** serves the frontend with the same headers nginx did, `/healthz`, `/api/info`, the mode fixed at startup (demo only; it refuses to start with any Home Assistant setting). It replaces nginx in the image. The configuration store moved to step 5, where it is first used.
2. **Sign-in and sessions:** OIDC with PKCE, state and nonce (`oauth4webapi`, no further dependencies); person sessions of 12 hours kept in memory, so a restart signs people out until pairing (step 3) brings a store (changed 2026-12-20, owner's decision of 2026-12-18: renewed by use at most once an hour, ended after 7 days without use and 30 days after sign-in, kept hashed in `DATA_DIR/sessions.json`; a stream re-checking a session only looks, so the renewal waits for a request that can carry the new cookie; the same for device sessions); logout; tests against a fake identity provider for every refusal. Still demo data.
3. **Pairing:** without a session a visitor chooses between signing in and pairing. The tablet shows an 8-character code (5 minutes) bound to it by a cookie; a signed-in person types it under Settings, Devices, names the device and confirms. The device session ends after 3 days without use and is kept (hashed) in `DATA_DIR/devices.json`, so restarts keep tablets in. A device cannot pair or remove devices; five wrong codes block a person for five minutes.
4. **Home Assistant connection, read-only:** `DASHBOARD_MODE=live`, token from a mounted file, WebSocket connect, reconnect with backoff and a keep-alive, registry discovery (floors, areas, devices, entities) refreshed on every connect, on every registry change event (a non-admin user may subscribe to those, checked in the 2026.11.1 source) and every 15 minutes. Only the commands in `READ` can be sent; tested against a fake Home Assistant. A non-admin user suffices (checked in the 2026.11.1 source). Live since 2026-11-18 (token: see A3).
5. **Configuration in the backend:** `DATA_DIR/config.json`, replaced atomically (A10), at `/api/config` with a revision, so a save based on an older one is refused (409) and the newer version shown. A person saves, a paired device only reads and shows no edit buttons; the browser keeps a cache and checks for changes every minute. The first person to sign in brings their browser's configuration along. A device that finds a configuration skips the setup. Export and import stay as they were. Not yet: per-device setup steps and a migration between configuration versions (there is one version so far).
6. **Live states:** `subscribe_entities` (no admin needed, checked in the 2026.11.1 source), states kept in memory, limited to the domains the dashboard shows (also in the registry), without hidden people, cleaned of context and reduced to an allowlist of the attributes the dashboard reads, per domain (people keep their name only; address, geocoded location and Wi-Fi name entities are left out), at `/api/ha/states` and as server-sent events at `/api/ha/stream` (batched every 0.5 s, every state again after a reconnect, at most 20 streams). Tested against the fake Home Assistant. 6b: in live mode the frontend waits for the first states (so no demo data appears as if it were the house), then builds the same data shape as the demo from them (`app/frontend/js/live.js`): Home Assistant areas become rooms, its floors become floors (areas without one go on "Other"), and lights, switches, climate, media players, door and motion binary sensors and temperature sensors fill the rooms. Names are shown as literal, escaped text. Unavailable and removed entities show as unavailable. Controls answer "read-only for now" until step 10. People show their zone only (home, away, the zone's name or unknown), without a phone battery, and their picture from Home Assistant when they have one: the state says `picture: true` and the backend serves the image at `/api/ha/avatar/<person>` (fetched from Home Assistant's own address, `/local/` or `/api/image/serve/` paths only, PNG, JPEG, WebP or GIF up to 1 MB, cached 10 minutes). Per entity, a room's settings can set read-only (shown, never switched: no control on its tile, refused by every action, and by the backend once commands exist in step 10) and ignore when unavailable (greyed, not counted and no warning while offline). Both are kept with the entity in the household configuration, so they hold in every room; only a signed-in person can change them, and unlocking needs a second tap. Watering, the evening card and EV charging keep demo data and say so (energy since step 7, the network since step 8); weather and the camera event are not shown.
7. **Energy and climate, read-only:** the backend reads Home Assistant's Energy settings (`energy/get_prefs`), today's change of every statistic they name (`recorder/statistic_during_period`, calendar day, converted to kWh and m³ by Home Assistant) and the solar forecast, every 5 minutes, and serves them at `/api/ha/energy`. None of these needs an admin user (2026.11.1 source). Their parameters come from the Energy settings only, checked against the entity id format; a request cannot change them. The browser picks the live power per slot (solar, grid, house, battery charge and power): automatic from the Energy settings, none, or a sensor chosen in the settings. Derived values (consumption, self-sufficiency, solar used, forecast share) appear only when every part is known; gas and water get their own card; what has no source (generator, grid frequency, battery health) is not shown. Climate shows what the device is doing (`hvac_action`) and a low/high range where the device keeps one.
8. **Network, read-only:** the backend builds the map at `/api/ha/network` from the UniFi and ZHA entries of the registries and the raw states, so MAC and IP addresses, host names and Wi-Fi names stay in the backend; the browser gets opaque ids, names, models, online state, Wi-Fi band, battery and signal quality. UniFi: the gateway, access points and switches through their uplink, wireless clients through their access point, online clients without one under "Wired" (Home Assistant names no switch port). Zigbee: the coordinator and its devices; router or end device and the real routes need an admin user, so they are left out. The WAN card shows the gateway's state, uptime, CPU and memory, and the last result of Home Assistant's Speedtest.net integration (download, upload, ping, when it ran) when that integration is set up; without it the speedtest is not shown. Home Assistant's UniFi integration does not expose the console's own speedtest (2026.11.1 source). There is no ping history, outages or traffic. Sources follow the settings and what Home Assistant has; the demo's availability list is not shown. Checked on a real 2026.11.1 instance with a non-admin user.
9. **Music, read-only (approved 2026-11-27, design approved 2026-11-29, built 2026-11-29):**
   - What Home Assistant 2026.11.1 gives, checked on the real instance (counts only): Cast speakers (play, pause, stop, volume; no previous or next unless the media allows it) and permanent Cast groups (device model "Google Cast Group", no area), plus TVs, a streaming box and an account player. No player reports `group_members` or the grouping capability: the cast integration tracks membership internally and exposes neither, and it skips temporary groups made in Google Home (source checked). While a permanent group plays, its members' own entities show the group's media.
   - Shown live: every managed player with its state, title, artist and volume, from the live states; a permanent group as a group (kind from the device model, sent by the backend in the registry); controls by each player's reported capabilities, answering "read-only for now" until step 10.
   - Configuration (already in the settings): which players are managed (by default Cast speakers and Cast groups; TVs, streaming boxes and account players can be added), their names, and the members of each permanent group, chosen by the household because Home Assistant does not report them. A member's own state is shown as Home Assistant reports it; nothing is inferred.
   - Rooms: a speaker belongs to the room of its area, through the existing area links (2.8); a group has no area and appears on the music screen only.
   - Left out, and said so: temporary grouping (join and unjoin), because no player here reports it; album art, which carries a token in its address (a backend proxy like the person pictures can follow if wanted).
   - Unavailable players, and players Home Assistant only restored after a restart (`restored`, its integration gone), are not managed by default; a managed one that becomes unavailable shows as unavailable, with no controls.
   - Allowlist: `restored` is added to the media player attributes; nothing else.
   - A saved configuration keeps its own list of managed players; the defaults apply where none is saved. Group members are picked under Settings, Music.
   - Tests: discovery and defaults (speakers and groups managed, TVs and restored players not); group kind from the registry; members from the configuration only; capabilities from `supported_features`; unavailable, restored and odd states in every layout and language; no service call is ever sent (the command list stays read-only).
9b. **Calendars, read-only (asked for by the owner 2026-12-06):** a Week card, Monday to Sunday with arrows from one week back to four ahead, from the calendars chosen under Settings, Calendars, each in its own colour (six theme colours, changeable). The backend reads Home Assistant's REST calendar API (`GET /api/calendars/<calendar>`, no admin needed) for ids that Home Assistant lists and the household configuration holds, keeps each calendar's week for 4 minutes (a failure 1 minute; devices asking at once share one query) while browsers check each minute and when the page shows again, so a change shows within 5 minutes and the calendar's server is asked at most every 4 minutes per calendar and sends calendar, start, end, all-day and title only. Privacy marker: a title starting with 🔒 makes the item private; its title stays in the backend and the card shows "Private" with the times. Home Assistant's calendar events carry no privacy class (2026.11.1 source), so the title is the marker. Calendar entities are not streamed and not in the registry. Live, until a calendar is chosen the card asks for one with a button to the settings; it is hidden only while Home Assistant has no calendar.
10. **Commands.** Status in one place: the milestone tracker in `PROJECT_PLAN.md`, section 11. Design revised 2026-12-17 after the owner's review; the backend authorizes every command, every time. Neither the interface, the child lock on screen nor Home Assistant's account is a security boundary.
   - **Why the backend decides (source, Home Assistant 2026.11.1).** A normal user may control every entity (`USER_POLICY = {entities: True}`, `auth/permissions/system_policies.py`); only the read-only group is limited. Second line of defence: the dashboard's Home Assistant user stays in the read-only group until commands are turned on, so Home Assistant itself refuses every service call even if the backend has a bug. Moving it to normal users is part of turning commands on, by the owner.
   - **People.** A person is someone the identity provider lets into the dashboard: a member of the dashboard's access group, with MFA enforced by the identity provider. Every person has the same rights; restricting a person is not planned (the group is the control in a household). The backend checks with the identity provider every 15 minutes that the person still has access, so removing someone from the group ends their dashboard session within 15 minutes; Settings has "sign out everywhere". How (source, authentik 2026.11.0; to build in step 10): a refresh token does not re-check the application's group binding (`providers/oauth2/token/refresh_token.py` checks only that the token exists, has not expired and its user is active), but the userinfo endpoint fills its claims at request time, and authentik's default `profile` mapping includes `groups`. So the backend asks for `offline_access` as well (the provider needs that scope mapping), keeps the refresh token encrypted with a key from the Secret, refreshes every 15 minutes, reads `groups` from userinfo and ends the session when the access group is missing or the refresh is refused (user deactivated, token revoked or expired: refresh tokens last 30 days by default, as long as a session). Rejected: an authentik API token for the dashboard, which would let it read every user. Changing a tablet's rights or PIN, and turning commands back on, needs a sign-in within the last 10 minutes; otherwise the identity provider is asked again.
   - **Tablets.** A paired tablet has the rights a person gave it, kept by the backend with the pairing. A new tablet gets lights and music. A tablet can never change rights, its own or another's. A change takes effect at once: it ends the tablet's unlock window and its open confirmations, and is logged with the person's opaque id.
   - **Risk per command, not per category.** Only these commands exist; anything else is refused:

     | Command | Class | Why |
     |---|---|---|
     | `light.turn_on`, `light.turn_off` (one light; `brightness_pct` 1 to 100 if it dims) | Everyday | One lamp, undone by the next tap |
     | `media_player.media_play`, `media_pause`, `media_next_track`, `media_previous_track`, `media_stop`, `volume_set` (0 to 1) | Everyday | Sound only; volume bounded |
     | `climate.set_temperature` (within the entity's min and max), `set_hvac_mode`, `set_fan_mode`, `set_preset_mode` (from the entity's own lists) | Everyday | Bounded by the device; no schedules |
     | `switch.turn_on`, `switch.turn_off` | Elevated | A switch can power anything; each one is enabled for commands by a person, per entity |
     | `scene.turn_on` | Elevated, confirmed | Changes several devices; each scene enabled by a person |
     | All lights off (several `light.turn_off`) | Elevated, confirmed | Several devices |
     | Watering: `valve.open_valve`, `valve.close_valve`, `switch` linked to the watering card | Elevated, confirmed, off | No watering device in Home Assistant yet (owner, 2026-12-17): built and tested against the fake Home Assistant only, off until a device exists and is tested with the owner. Only devices that close by themselves after a run time (on the device or in Home Assistant) may be enabled, because a valve left open by a restart floods |
     | Locks, alarm panels, garage doors, gates | Risky | Not in step 10. Needs its own design; adding a service to a list never makes one available |

     A tablet may send the everyday and elevated commands it has been given once unlocked, by hold or PIN; a person may send all of them. Confirmed commands ask first, on a tablet and for a person. Risky commands are not in step 10; when designed, a hold will never open them.
   - **Child lock, fail closed.** For a paired tablet the backend keeps the lock state, idle time, PIN hash and failed tries.
     - Default after pairing: locked, unlock by hold.
     - Locked: no command at all. The lock's scopes ("lights stay usable", "only settings locked") apply to looking around only.
     - Hold (3 seconds, for guests) or PIN: opens what the tablet has been given. A hold proves no identity, which is why risky commands, once designed, will need the PIN or a person.
     - Which method unlocks is the tablet's lock setting, chosen by a person.
     - The unlock window ends after the idle time without use, at once on locking (on the tablet or by a person elsewhere), on a rights change, on "stop all commands", and on any restart or lost session: windows live only in memory. Ending a window drops its confirmations. Anything uncertain means locked.
   - **PIN.** 6 digits. Set or changed only by a person with a recent sign-in, never on the tablet; a forgotten PIN is replaced by a person, there is no recovery route on the tablet. Stored as scrypt with a per-tablet salt, compared in constant time. Failed tries are counted per tablet (not per session) and kept on disk: after 5, a wait of 30 seconds that doubles per further failure up to 15 minutes; after 20, the PIN is off until a person sets a new one. Hashes, salts and counters never appear in an API response, log, diagnostic or export (including the settings export).
   - **Confirmation.** A confirmed command first returns 428 with an id from a cryptographic random source, kept server-side, bound to the session, the tablet, the entity, the service, the exact validated parameters and the class; valid 30 seconds, once. The backend removes the id before it does anything else with the request, so two requests racing for it cannot both pass (Node runs one request's synchronous code at a time). Locking, sign-out, revocation, a rights change, "stop all commands" and a restart drop all ids. A modified parameter, another session or tablet, an expired or used id: refused. Uncertain means not sent.
   - **Validation.** One strict schema per command: unknown JSON properties refused, exact types, bounds and enums; body at most 2 KB. The entity id must match `^[a-z_]+\.[a-z0-9_]+$` and its domain must equal the command's. Immediately before the call the backend checks again against the current registry, states and household configuration: shown, not hidden, not a configuration or diagnostic entity, in the right class, enabled for commands where that is required, available (not unavailable, unknown or restored), and the capability supported now. Nothing from the browser is trusted beyond the entity id, command name and parameter values, all re-checked.
   - **The call itself.** The backend builds `call_service` from the validated values: domain and service from its own table, `target` one entity id, `service_data` only the validated keys. No templates, scripts, URLs, lists or browser-supplied service data. `call_service` exists only in the command module, behind the one authorization function; the read routes stay read-only and the read command list (`READ` in `ha.js`) never gets it.
   - **Limits, refused rather than queued.** Per session, per tablet and per person across sessions: a tablet 20 commands a minute, a person 60; in total 120 a minute; at most 3 in flight in the whole backend; at most one command per second per entity, and none while an earlier one to it is still pending. Over a limit: 429, nothing queued. Home Assistant not connected: 503 at once. All counters are bounded maps with expiry.
   - **Outcome.** Four answers, never "success" because Home Assistant accepted a call:
     - accepted: Home Assistant accepted the call (its result carries the call's context id; checked in the 2026.11.1 source, `websocket_api/commands.py`);
     - done: a state change carrying that context id arrived (the streamed changes carry it, `websocket_api/messages.py`; the backend matches before it strips context), within 5 seconds;
     - failed: Home Assistant returned an error, or the device is unavailable;
     - unknown: no answer within 10 seconds, or no matching state change. The interface says so; nothing is retried. A state change with another context never completes this command.
   - **Off switches.** `commands.enabled` in the chart: missing or invalid means off. "Stop all commands" in Settings stops everyone, people included; turning it back on needs a recent sign-in. While off, every command is refused server-side, windows and confirmations are dropped, the interface shows commands as unavailable; a call already sent cannot be taken back and is logged.
   - **Log.** One line per command and per refusal: time, actor kind and opaque id, class, command, result, duration. Only values from the backend's own tables are written, so nothing from a request can reach the log. Never: PINs, tokens, cookies, entity ids, names or parameter values. Logs go to the container's output and are kept as long as the cluster keeps them; no dashboard route serves them. To investigate, a signed-in person matches the opaque tablet id to its name under Settings, Devices.
   - **Tests first.** Written before the commands, as crafted requests against the backend with a fake Home Assistant; every refusal proves no service call was made. Cases: no session; expired, revoked and signed-out sessions; person removed from the access group; removed tablet; locked tablet; window expired; hold asking elevated; tablet without the category; rights changed while a request is pending; stale, hidden, diagnostic, unavailable and restored entities; entity not enabled for commands; unknown command; service on the wrong domain; extra JSON properties; wrong types and out-of-range values; unsupported capability; confirmation modified, expired, reused, from another session, and two requests racing for one id; PIN brute force across sessions and restarts, the cap and the 20-try stop; commands off in the chart, missing or invalid setting, "stop all commands" while a command is pending; cross-site; rate limits across several sessions; Home Assistant down, slow, erroring; state change late, missing or from another context; two quick commands to one entity; PIN data absent from every response, log and export. Automated tests never touch real devices.
   - **Before commands are turned on**, in this order: the security review (`PROJECT_PLAN.md` 7.4) covers the command module, authorization, pairing, sessions, PIN, confirmation, limits, logging and the running preview, with no open critical or high finding; the device tests on the iPad Air 2 and the iPhone 13 with the owner present, on one lamp and one speaker first (lock, PIN, pairing, revocation, network loss, double taps, the off switches, no false success); then the owner's explicit go. A passing build, test suite or preview release is not that go.
   - **Owner decisions (2026-12-17):** go for step 10; a paired tablet may send commands, not while its child lock is on; hold to unlock stays for guests; a tablet starts with a few rights that a person extends in Settings; any signed-in person may change them, with a recent sign-in; the reviewed design above agreed; watering built but untested until a device exists.

Then Phase 3: chart for the backend, network policies as above, sealed Secret.

### Parked: a "Connect" button

Discussed and parked on 2026-11-18. The idea: someone signs in at Home Assistant as the dedicated user and the backend keeps its own token, so nobody copies or seals one.

- For: installs without GitOps or sealed secrets; a credential of its own that Home Assistant lists and revokes separately; rotation without a change in git.
- Against: no gain where the token comes from a Secret; signing in as yourself would give the dashboard admin rights; the browser needs Home Assistant's own address next to the internal one; the token lives on the volume, outside git; two ways in to test and document.
- If it is ever built: the Home Assistant address comes from the server configuration only, never from a request; admin users are refused; a token from the Secret always wins; only a signed-in person may use it, never a paired device. First verify how long a token obtained this way lasts.

## Tests

Automated tests use a fake Home Assistant (a small WebSocket server in the test suite), never the real one. What has been seen on the real instance is listed separately in [testing.md](testing.md#read-only-integration-acceptance), with the gaps.

Device checklists stay separate for the iPad Air 2 and the iPhone 13 (`docs/device-testing.md`).

## Compatibility baseline

Safari 15 on iPadOS 15 (iPad Air 2) is a first-class target, then current Safari on iPhone, then current desktop browsers. ES2021 syntax ceiling, checked by lint; no dependency that needs a newer browser.

## Decided by the owner (2026-11-17)

1. Go for Phase 2, starting at step 1.
2. A5: OIDC instead of forward-auth. Live in the preview since 2026-11-17.
3. A1: Node, not Python.
4. A7: device sessions that end after 3 days without use (owner, 2026-12-04; 30 days before).

## Where this differs from the review of 2026-11-17

- The review asks not to publish or deploy without explicit approval. Merging a pull request in this repository deploys nothing: publishing an image and changing the chart each need the owner's approval, and anything that gives the cluster a Home Assistant credential needs it explicitly.
- The review proposes a development environment "with restricted permissions" in Home Assistant. Home Assistant offers no such restriction for service calls, so the restriction lives in the backend (A4), in development too.
