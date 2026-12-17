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
- **Lifetimes are separate:** the identity provider's session, the dashboard's person session (12 hours) and the device session are independent; ending one does not end the others, except that revoking a device ends its session at once.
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
2. **Sign-in and sessions:** OIDC with PKCE, state and nonce (`oauth4webapi`, no further dependencies); person sessions of 12 hours kept in memory, so a restart signs people out until pairing (step 3) brings a store; logout; tests against a fake identity provider for every refusal. Still demo data.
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
10. **Commands (approved 2026-12-17; design below waits for the owner's approval before it is built):**
   - **Why the backend decides.** In Home Assistant 2026.11.1 a normal user may control every entity (`USER_POLICY = {entities: True}` in `auth/permissions/system_policies.py`); only the read-only group is limited. The dashboard's user must be a normal user to send commands, so Home Assistant itself limits nothing: every rule below is enforced by the backend, never only by the interface.
   - **One route, a fixed list.** `POST /api/ha/command` with `{ entity, service, data, confirm? }`. Only these pairs exist, each with its own parameter check against what the entity reports (supported features, modes, min and max); there is no general service call:

     | Category | Services | Parameters |
     |---|---|---|
     | Lights | `light.turn_on`, `light.turn_off` | `brightness_pct` 1 to 100, only if the light dims |
     | Switches | `switch.turn_on`, `switch.turn_off` | none |
     | Heating and cooling | `climate.set_temperature`, `set_hvac_mode`, `set_fan_mode`, `set_preset_mode` | temperature within the entity's min and max; modes from the entity's own lists |
     | Music | `media_player.media_play`, `media_pause`, `media_next_track`, `media_previous_track`, `media_stop`, `volume_set` | volume 0 to 1; only what the player's supported features allow |
     | Scenes | `scene.turn_on` | none; only scenes the household added to the dashboard |
     | Watering | `switch.turn_on`, `switch.turn_off`, `valve.open_valve`, `valve.close_valve` | none; only entities linked to the watering card |
     | Risky | reserved for locks, alarm panels, garage doors and gates, and actions on more than one device ("all lights off") | per service, when added |

   - **Which entities.** Only entities the dashboard shows: in the registry, in a streamed domain, not hidden or a configuration or diagnostic entity, and linked to a room or card in the household configuration. Anything else is refused with the same answer as an unknown entity.
   - **Who.** A signed-in person may send every category; risky commands need a confirmation. A paired tablet may send only the categories it has been given, and only while the backend has it unlocked.
   - **Rights per tablet.** Kept by the backend with the pairing. A new tablet gets lights and music. Any signed-in person may change a tablet's categories in Settings, Devices; the log records which person (as an opaque id) changed what. Risky is never sent by a tablet without the PIN, even when the category is given. Removing a tablet ends its rights with its session.
   - **The child lock moves to the backend for a paired tablet.** The backend keeps each tablet's lock state, unlock method, idle time and PIN hash (scrypt, per-tablet salt).
     - Locking: by the tablet itself (idle, the lock button) or by a signed-in person from another device ("lock the tablet now").
     - Hold to unlock (3 seconds, for guests): the backend opens a command window for the everyday categories. It cannot tell who held, so it never opens risky.
     - PIN: checked by the backend, 5 wrong tries then a wait that doubles from 30 seconds, counted per tablet. A correct PIN opens the everyday categories and, for 2 minutes, risky.
     - The window ends after the tablet's idle time without use (use renews it) and at once on locking. A command outside the window is refused (423), so a stale page or a page that missed the lock cannot send one.
     - While locked, a tablet sends nothing, except what the lock's existing scope deliberately leaves open ("lights stay usable" or "only settings locked"), which the backend applies the same way. Risky is never open while locked.
     - Limit: a hold proves no identity. The lock stops a child, not someone who knows to hold; the PIN and the risky class are what protect the doors.
   - **Confirmation, enforced by the backend.** A risky command first returns 428 with a confirmation id bound to the session, the entity, the service and the parameters, valid 30 seconds and once; the interface asks, and only the repeat with that id is sent.
   - **Rate limits.** Per session: a tablet 20 commands a minute, a person 60, at most 3 in flight; above that 429. Values are a starting point, tuned after the device test.
   - **Log.** One line per command and per refusal: time, actor kind and opaque id, domain, service, result, duration. No entity ids, names, parameters or values (the dashboard's privacy rule for logs).
   - **Outcome, never optimistic.** The backend waits for Home Assistant's result (10 seconds); the interface shows the command as pending until the new state arrives on the stream (5 seconds), then the real state. A refusal, a timeout or an error is shown as such; nothing is retried by itself.
   - **Off switch.** Commands are off until turned on in the chart (`commands.enabled`); a signed-in person can also stop all tablets from sending commands in Settings at once.
   - **Unchanged.** Cross-site requests are refused (the existing `foreign` check), JSON only, session cookies as today. The read routes stay read-only. A removed or expired tablet session is refused before anything else.
   - **Tests.** Crafted requests, not through the interface, for every case: person; unlocked tablet with and without the category; locked tablet; window expired; hold window asking risky; PIN window after 2 minutes; wrong PIN backoff; removed tablet; no session; cross-site; unknown service; known service on the wrong domain; parameter out of range or not supported; entity not shown, hidden or diagnostic; risky without, with a wrong, an expired and a reused confirmation id; rate limit; commands off. Each expects the exact refusal and no call to the fake Home Assistant. Tests on real devices only with the owner present.
   - **Owner decisions (2026-12-17):** go for step 10; a paired tablet may send commands, but not while its child lock is on; hold to unlock stays for guests; a tablet starts with a few rights that a signed-in person extends in Settings; any signed-in person may change a tablet's rights.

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
