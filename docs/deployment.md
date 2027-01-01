# Deployment

The dashboard is **in production** since 2026-12-21, with device commands on since 2026-12-24. It started as a preview in the cluster (2026-11-16). Releasing (a version, the image and its pin in the dashboard's chart) has a standing permission; any other chart or cluster change needs the owner's approval (`PROJECT_PLAN.md`, approval boundaries). Environments: [phase-2-architecture.md](phase-2-architecture.md#environments).

## What runs

| Part | Where | State |
|---|---|---|
| Image | `Containerfile` and `app/backend` here; published by the Image workflow to the GitHub container registry | Published 2026-11-16: public, amd64 and arm64 |
| Chart | A separate, private Helm repository | Merged; live, OIDC sign-in, commands on |
| Rollout | A merge there, synced by the cluster's GitOps tooling | Running; the image digest is pinned in the chart |

The image runs the Node backend (`app/backend`), which serves the frontend. In demo mode (the default) it serves synthetic data and refuses to start when any `HASS_` or `HOME_ASSISTANT_` setting is present. In live mode it reads Home Assistant, and switches devices only with commands turned on (see below). The same image does both. It runs as a non-root user with a read-only root filesystem; it writes only to the data volume. It listens on port 8080 and answers `/healthz` for probes. Since 2026-11-17 the backend signs people in itself with OIDC against the identity provider (`AUTH_MODE=oidc`); there is no forward-auth at the ingress any more.

For probes and monitoring, both without sign-in: `/healthz` answers 200 while the server runs; use it for liveness and readiness. `/healthz/data` answers 200 while Home Assistant's data arrives and 503 while it does not; use it for an alert only, since a restart does not repair a Home Assistant that is away.

The chart runs it in its own namespace: Pod Security `restricted`, inbound from the ingress controller and the uptime monitor only, outbound to DNS, the identity provider and the Home Assistant API port only, the image pinned by digest. Its test boots the pinned image the way the pod runs it.

To publish: Actions, Image, Run workflow. It builds for amd64 and arm64 and pushes the commit SHA and the channel name as tags. The package is public, so the cluster needs no pull secret. A new build is deployed by putting its digest in the chart.

Check it locally:

```bash
podman build -t dashboard:dev .
```

```bash
podman run --rm --read-only --read-only-tmpfs=false --user 101:101 -p 8080:8080 dashboard:dev
```

`--read-only-tmpfs=false` matters: without it podman adds writable `/run` and `/var/tmp` of its own, which a pod does not have.

Settings, About in the running dashboard shows the commit the image was built from.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Listening port |
| `HOST` | all interfaces | Listening address; `127.0.0.1` for local development |
| `DASHBOARD_MODE` | `demo` | `demo`, or `live` to read Home Assistant. `live` needs `AUTH_MODE=oidc` or `hass`, or `HOST=127.0.0.1` |
| `HASS_URL` | | Live: the http(s) address of Home Assistant, for example its Service inside the cluster. Never sent to the browser. Plain http sends the token unencrypted, so it is accepted only for a host inside the cluster (a Service name), this machine, or a private, link-local or `.local` address; anything else needs https. Inside the cluster this trusts the pod network: traffic between nodes is unencrypted unless the cluster encrypts it (k3s: `--flannel-backend=wireguard-native`) |
| `HASS_TOKEN_FILE` | | Live: file holding the long-lived token (a mounted Secret). Preferred over `HASS_TOKEN`; set exactly one. Re-read on every reconnect |
| `AUTH_MODE` | `none` | `oidc` signs people in at an identity provider, `hass` with [their Home Assistant account](#sign-in-with-a-home-assistant-account) (live mode only); everything but `/healthz` then needs a session |
| `HASS_PUBLIC_URL` | | Only for `AUTH_MODE=hass`: the address at which a browser reaches Home Assistant, without a path. Home Assistant's login page opens there |
| `OIDC_ISSUER` | | Issuer URL of the identity provider, https only. For example, with authentik: `https://<host>/application/o/<slug>/` |
| `OIDC_CLIENT_ID` | | Client id of the provider |
| `OIDC_CLIENT_SECRET` | | Client secret; from a Secret, never in values |
| `PUBLIC_URL` | | For either sign-in: the dashboard's own https URL; the redirect URI is `PUBLIC_URL/auth/callback` |
| `OIDC_ACCESS_GROUP` | | The group that may use the dashboard. Set, it turns on the identity check: every 15 minutes the backend refreshes each person's token and reads their groups from userinfo, and signs out whoever left the group, was deactivated or revoked. Needs `offline_access` and the refresh token grant at the provider (below); without a refresh token, sign-in is refused. The refresh token is kept sealed with a key derived from `OIDC_CLIENT_SECRET`, so rotating the secret signs everyone out once |
| `SESSION_IDLE_DAYS` | `7` | A person session ends after this many days without use (1 to 90); each use renews it |
| `SESSION_MAX_DAYS` | `30` | A person session ends this many days after sign-in, used or not (from `SESSION_IDLE_DAYS` to 365). `SESSION_HOURS` was replaced by these two; if it is still set, the server does not start |
| `COMMANDS_ENABLED` | off | Device commands (step 10). Only the exact value `true` turns them on; missing or anything else is off. The chart sets it from `commands.enabled` (default `false`). The tablets' lock and the household PIN work either way |
| `COMMANDS_ENTITIES` | none | Which entities may be switched once commands are on: entity ids separated by commas, or `*` for every one. Missing, empty or malformed opens none, for people too. Starting with one lamp and one speaker keeps a first test small; every other control then says it is not switchable from here yet |
| `DATA_DIR` | `/data` | The paired devices (`devices.json`), the person sessions (`sessions.json`, hashes only), the tablets' lock settings, rights and PIN hashes (`commands.json`) and the household's configuration (`config.json`, with its last 15 versions in `config-history.json`). Needs a writable volume; losing it means pairing the tablets again and restoring the configuration from an export. A file that cannot be read stops the start, and so does a damaged `config.json` or `commands.json`; the log names it. Put back a copy, or remove it to start without: the settings are then empty and every device has the default lock and rights |

Any variable starting with `HASS_` or `HOME_ASSISTANT_` stops the demo from starting.

### Live mode: the Home Assistant user and token

1. In Home Assistant, Settings, People, add a person for the dashboard alone (decision A3: never reuse another application's user or token) with "Can log in" on and "Administrator" off. A non-admin user is enough: listing floors, areas, devices and entities needs no admin rights (checked in the 2026.11.1 source).
2. Log in as that user, open its profile, Security, and create a long-lived access token. Copy it once; it is not shown again.
3. Seal it straight from the clipboard, so it never lands in a file or the shell history (macOS shown):

   ```bash
   pbpaste | tr -d '\n' | kubeseal --raw --controller-name <controller> --controller-namespace <controller namespace> --scope namespace-wide --namespace <dashboard namespace>
   ```

4. Put the output in the chart's sealed Secret and mount it; point `HASS_TOKEN_FILE` at the mounted file. The token itself never goes into chat, a log, a document, an issue or the repository; only the sealed form is committed.
5. Check the switch: the backend logs `home assistant: connected` after its restart, and the dashboard's user shows the new token as used (its profile, Security, "last used"). The token the dashboard used before must show no new use from then on; leave it with the application it belongs to.
6. Optional: check independence by revoking the dashboard's token (only the dashboard disconnects, its log says the token was refused), then create a new one and repeat from step 3. Not needed by default: Home Assistant tokens belong to one user and one token, so revoking the dashboard's cannot affect another application, and step 5 already shows which token the dashboard uses.

The backend connects over Home Assistant's WebSocket API and can send only the authentication, a keep-alive ping, the four registry list commands, the live-state subscription and a subscription to the four registry change events (`READ` and `REGISTRY_EVENTS` in `app/backend/ha.js`); anything else is refused before it is sent. Signed-in people and paired devices get the connection state at `/api/ha`, the registry at `/api/ha/registry`, every state at `/api/ha/states`, the network map at `/api/ha/network` (no addresses), people's pictures at `/api/ha/avatar/<person>`, the cover of what a speaker plays at `/api/ha/cover/<media player>`, camera snapshots at `/api/ha/camera/<camera>` (fetched over HTTP from Home Assistant's camera proxy with the same read-only token; private unless a person makes the camera visible to guests), the calendars at `/api/ha/calendars`, a week of the chosen calendars at `/api/ha/calendar` and a live stream (server-sent events) at `/api/ha/stream`; Settings shows the connection state. States reach the browser without Home Assistant's context (which user did something) without any attribute that can carry a credential (`entity_picture`, names containing token, password or secret), and without network identifiers or locations: MAC and IP addresses, host names, Wi-Fi names and coordinates are filtered, people, trackers and zones keep their name only, and address, geocoded location and Wi-Fi name entities are not sent. The pod needs egress to the Home Assistant API port, and Home Assistant's namespace must admit the dashboard's.

Optional integrations: the network screen uses Home Assistant's UniFi Network and ZHA integrations, and shows a speedtest on the WAN card when the Speedtest.net integration is set up (add Speedtest.net under Settings, Integrations; no account needed). Without one of them that part is left out. Speedtest.net runs inside Home Assistant and adds about 215 MiB to its memory for each test (and it runs one at every start): give Home Assistant the headroom, turn off the integration's polling (its system options) and run it once a day from an automation with `homeassistant.update_entity`.

Calendars (the Week card): the backend reads one week of events with a GET to Home Assistant's calendar API (`/api/calendars/<calendar>`, no admin needed) for the calendars chosen under Settings, Calendars, never anything else. The browser gets each event's calendar, times and title; notes, location and attendees stay in the backend. An event whose title starts with 🔒 reaches the browser as "Private" with its times only. To show an iCloud calendar:

1. Share the iCloud calendar (on the iPhone: Calendar, the calendar's info, Add Person) with an Apple Account used for the dashboard alone, not one signed in on a device everyone uses: its own Calendar app would show private items in full.
2. Sign in to that account at account.apple.com, Sign-In and Security, App-Specific Passwords, and create one for Home Assistant.
3. In Home Assistant, Settings, Integrations, add CalDAV with URL `https://caldav.icloud.com`, the account's email address and the app-specific password. Its calendars appear as `calendar.` entities.
4. In the dashboard, a signed-in person opens Settings, Calendars, switches on the calendars to show and picks a colour for each.

Waste: the evening card says what is collected today and tomorrow, from a calendar with one all-day event per collection, as the waste integrations for Home Assistant make. The dashboard takes the first calendar whose id contains afval, waste, garbage, trash, rubbish or recycl; choose another, or none, under Settings, Household, Waste and parcels. Every device shows it, also without a PIN, so choose a calendar with nothing else in it.

What the home screen shows without any setup, as soon as Home Assistant has it (no admin needed for any of it):

| On the screen | What Home Assistant needs |
|---|---|
| Weather | A weather entity with an hourly or daily forecast; `weather.forecast_home` first, else the first one. The backend subscribes to its forecast (`weather/subscribe_forecast`). The card carries the credit line of the source |
| Appliances | A list helper (`input_select`), a sensor or a binary sensor whose id contains wash, dryer or dishwasher (or wasmachine, droger, vaatwasser) and status, state or cycle. Another one, such as the power sensor of a smart plug, can be chosen under Settings, Household, Appliances: above 10 W the appliance runs. Words it knows: on, running, washing, drying, finished, done, idle, off and the like, in English and Dutch; another word shows as it is |
| Solar to spare | A power sensor for the grid, and one for the panels if there is one. It shows after a minute of at least 500 W going back, until it is less than 200 W |
| Doorbell | An event with the device class `doorbell`. A doorbell that Home Assistant does not call so is chosen under Settings, Household, Doorbell: an event, or a sensor that goes on. The camera is the one of the same device, or a chosen one. Try it with the button there, then ring once: some doorbells send an event that is not a ring. A paired device shows the door only when its camera is visible to guests (the room's settings). It also rings aloud, unless that is off on the device. A browser plays nothing before somebody touched the page: after a reload, and an open screen reloads itself for a new version, touch the screen once |
| Parcels | The count sensors of a parcel integration (unit `parcels`: incoming, awaiting pickup) and its time of the next delivery, as the ones for PostNL and DHL make. Switch it off under Settings, Household, Waste and parcels |

Two more, set up by a person under Settings, Household:

- Switches from Home Assistant: on/off helpers (`input_boolean`) that get a switch on the lights card.
- Music, Favourites: a name and the address of a stream (`https://`, `http://` or `media-source://`). It plays on speakers that take an address (Google Cast does, a Spotify player does not); each device chooses which one on the music card. Several speakers at once need a group: make it in the Google Home app. Stations give the address for internet radios on their website.

To keep an item private, start its title with 🔒 in the calendar app. Home Assistant drops the iCalendar privacy class and Apple Calendar cannot set it, so the title is the only marker.

For local development: `DASHBOARD_MODE=live HOST=127.0.0.1 HASS_URL=http://<address>:8123 HASS_TOKEN_FILE=<file outside the repo> node app/backend/main.js`.

In the identity provider (for example authentik), create an OAuth2/OpenID provider (confidential client, authorization code, redirect URI as above, scopes `openid profile`) and an application bound to the group that may use the dashboard. For the identity check (`OIDC_ACCESS_GROUP`), also allow the `refresh_token` grant and the `offline_access` scope (authentik issues a refresh token only for that scope), and make sure userinfo carries `groups` (authentik's default `profile` mapping does). The pod needs egress to the identity provider. A signed-in person can end all their sessions with "sign out everywhere" (`POST /auth/logout-everywhere`).

### Sign-in with a Home Assistant account

For a house without an identity provider. **Built and tested with Home Assistant 2026.12.3; a later release may break it**, because Home Assistant makes no promise about how its sign-in behaves for other programs. Try signing in after every update of Home Assistant. If it stops working, people who are signed in stay signed in until the next check that Home Assistant really refuses, and paired devices do not depend on it at all.

Set, next to `DASHBOARD_MODE=live`, `HASS_URL` and the token:

| Variable | Example |
|---|---|
| `AUTH_MODE` | `hass` |
| `PUBLIC_URL` | `https://dashboard.example.com` |
| `HASS_PUBLIC_URL` | `https://home-assistant.example.com` |

Nothing has to be made in Home Assistant: no application, client id or secret. The settings starting with `OIDC_` must be gone, or the server does not start. The pod needs no other egress than to Home Assistant.

What to know before choosing it:

- **Every active Home Assistant account may sign in**, and sees and does the same as everyone else who is signed in. There is no group to limit it, as `OIDC_ACCESS_GROUP` does. Switch an account off in Home Assistant to keep it out; the dashboard then signs it out within 15 minutes.
- Home Assistant's login page names the address of the dashboard and warns that it is not a part of Home Assistant. That is its normal text for any other application.
- Two-step verification, if the account has it, is asked by Home Assistant itself, on its own page (not tested).
- Use https for `HASS_PUBLIC_URL`. Plain http is accepted for a house without it, but people then type their password over an open connection.
- A new `HASS_TOKEN` signs everyone out once: the stored sign-ins are sealed with a key made from it. Changing from `oidc` to `hass` or back does the same. Paired devices stay.

### Open screens after a release

An open screen reloads by itself once the backend serves another build, newer or older, so a rollback reaches it too. It checks every minute and waits until nobody has touched it for 2 minutes (10 with the settings or an editor open), until a screen with a child lock is locked, and until every change is saved. A screen that still runs a version before v0.26.0 needs one reload by hand.

## Design

As approved and running:

- A separate Deployment and Service, not a sidecar, in its own namespace with one NetworkPolicy to the Home Assistant API port (A8, confirmed 2026-11-23; see [phase-2-architecture.md](phase-2-architecture.md#network-architecture)).
- Non-root, read-only root filesystem, no service account token.
- Reachable on the local network and through VPN only. Sign-in by the backend itself, with OIDC against the existing identity provider (decided 2026-11-17, replacing forward auth).
- A NetworkPolicy: only the ingress controller reaches the dashboard, and the dashboard reaches only DNS, the identity provider and the Home Assistant API port.
- The Home Assistant token lives in a Secret that only the backend reads. It is never sent to the browser and never committed.
- The user's configuration is stored by the backend on a small volume.

## What you need for your own installation

- A Home Assistant long-lived access token for a dedicated user, created in Home Assistant and stored as a sealed Secret.
- An application and provider in the identity provider for the dashboard's host name.
- A host name and TLS certificate through the cluster's existing ingress setup.

## Verified, and still open

- The cluster enforces NetworkPolicy: verified 2026-12-25 for outbound traffic, from the running pod (only the Home Assistant API port opens). Inbound: reported 2026-11-01, not re-verified.
- Open, on the tablet: that a session cookie survives closing Safari and restarting the tablet, and lasts past 7 days.
- An IP allow-list for the LAN and VPN is on the dashboard's route since 2026-11-23.
- Rollback: the previous image tag and the previous configuration volume snapshot.
