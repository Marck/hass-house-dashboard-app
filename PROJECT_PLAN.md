# Home Assistant Dashboard: Project Plan

**Status:** In production since 2026-12-21, with live data; device commands on since 2026-12-24. The real tablet ran it for 24 hours (2026-12-29). Open: the other checks on the real tablet and phone (`docs/device-testing.md`). Details in section 11.  
**Delivery model:** Approval-gated. No implementation phase begins without explicit approval.  
**Repository visibility:** Public from day one. Treat every committed byte, Git history entry, build log, artifact, issue, screenshot, and test fixture as public.

## 1. Objective

Build a lightweight, responsive Home Assistant dashboard that reproduces the four supplied reference screens:

1. Room detail: climate, lights, occupancy/motion, power and device status.
2. Network: topology, connectivity, online/offline devices and WAN diagnostics.
3. Energy/property overview: solar production, battery, energy balance and consumption.
4. Whole-home overview: interactive isometric floor plan, room states and quick controls.

Target hardware is a tablet on Safari 15, a phone and current desktop browsers; a paired device can be any of them. The dashboard must be local-first; remote access is permitted only through VPN.

### Delivery phases

- **Phase 0: Preparation:** verify reference assets, architecture, compatibility and security baseline.
- **Phase 1: Design and artwork (mocked):** static prototype with synthetic data; no live Home Assistant calls.
- **Phase 2: Functional local web application:** implement backend API adapter and live Home Assistant REST/WebSocket integration; run locally on a PC.
- **Phase 3: Cluster deployment:** containerize and deploy to Kubernetes/k3s with CI and strict in-cluster API access.

## 2. Non-negotiable requirements

These apply across every phase, branch, tool, artifact, test, screenshot, CI job and deployment.

### 2.1 Privacy and public-repository safety

- Never include, expose, collect, persist, log, screenshot, commit or otherwise record usernames, passwords, tokens, API keys, cookies, personally identifiable information, or identifying information about the owner, household or household members.
- Assume the repository is public from its first commit. No temporary secrets or private household data may ever be committed.
- Do not put sensitive values in source code, Git history, sample configuration, `.env` files, fixtures, documentation, issue reports, commit messages, CI output, container layers, image metadata or test recordings.
- Use only generic display labels and synthetic IDs in public fixtures, examples, screenshots and documentation.
- If `ha-mcp` is used to inspect the current Home Assistant setup, inspect only what is necessary to understand the minimalist layout and device/entity categories. Do not export raw inventories, entity IDs, room labels, names, device identifiers, addresses, coordinates, network details or history into the public repository.
- Keep any real mapping between generic UI IDs and Home Assistant entity IDs in private runtime configuration or a secure server-side store, never in public source.
- Do not request or print credentials in chat, commands, source files or logs. Runtime secrets, if required, must be provisioned out-of-band through an approved secret mechanism.
- Maintain `.gitignore`, secret scanning, dependency scanning, safe logging and a pre-publication privacy checklist. These are safeguards, not permission to store sensitive data.
- CI must not echo environment variables or secrets. Avoid shell tracing in secret-bearing steps.
- Before every push, release, screenshot publication or artifact upload, perform a privacy review. If uncertain whether content identifies the household, exclude it.

### 2.2 Approval-gated implementation

- Work in small, reviewable increments and only on the currently approved phase.
- At each phase end, report deliverables, acceptance tests, privacy/security review, limitations and proposed next steps.
- Stop and wait for explicit approval before starting the next phase.
- Silence, a request for a plan, or approval of an unrelated item is not approval.
- Obtain explicit approval before inspecting live household data, connecting to live Home Assistant, changing cluster resources, modifying Helm configuration, publishing images or deploying.
- Phase 2 requires explicit Phase 1 approval. Phase 3 requires explicit Phase 2 approval.
- Cluster changes, Helm changes, CI publication and production deployment each require a described change plan and explicit approval.

### 2.3 Device compatibility and responsive behavior

- Target: a tablet on Safari 15, a phone and desktop.
- On iPhone/narrow layouts, **hide the large 3D/isometric artwork and interactive floor plan entirely**. Do not scale it down to a tiny, unreadable or untappable size. Replace it with a purpose-built compact room/status interface.
- On iPad and desktop, display the artwork at a useful size with legible labels and practical touch targets.
- Use responsive breakpoints based on available layout width, not device-name detection alone.
- Prefer progressive enhancement and browser features supported by older Safari. Avoid unnecessary dependencies, heavy animation, excessive DOM/SVG complexity and unsupported modern APIs.
- Ensure touch controls work without hover; use readable typography, comfortable touch targets and visible focus states.
- Test portrait and landscape where applicable on the actual target devices, not only emulation.

### 2.4 English and Dutch language switching

- Support English and Dutch only. Do not retain German text from the screenshots.
- Provide a visible language control:
  - English UI: button label **Language**.
  - Dutch UI: button label **Taal**.
  - Choices must be displayed as flag icon + `EN` and flag icon + `NL`.
- Switching language must update all dashboard text immediately without page reload or visible loading state.
- Translate navigation, room/device/entity labels, statuses, messages, accessibility labels, errors, tooltips, date/time labels and controls.
- Use central translation dictionaries and stable translation keys; avoid scattered inline language conditionals.
- If preference persistence is implemented, store only the language preference and no identifying information.

### 2.5 Theme and dark mode

Provide exactly these three user-selectable modes:

1. **Manual:** user chooses Light or Dark.
2. **Automatic:** switch between light and dark depending on whether the sun is down at the configured Home Assistant location. Once connected, prefer Home Assistant sun state (for example, `sun.sun`).
3. **Off:** disable dark mode and keep the light theme regardless of sun state.

Additional requirements:

- Make the setting discoverable and understandable in English and Dutch.
- In Automatic mode, update the theme when sun state changes without reloading the dashboard.
- In Manual mode, automatic sun changes must not override the user's choice.
- In Off mode, always use the light theme.
- The entire layout must remain visible and usable in both themes. Every card, label, chart, status, border, control and overlay must remain readable with sufficient contrast.
- Do not communicate status using color alone; retain text, icon or shape cues.
- Check focus, hover, disabled, warning, offline and selected states in both themes.
- If sun state is unavailable, use a documented safe fallback and keep the interface readable.
- Never put real location coordinates or identifying location data in public fixtures or repository configuration.
- Phase 1 uses a mock sun state to demonstrate Automatic mode; Phase 2 connects it to Home Assistant.

### 2.6 Architecture and integrations

- Home Assistant runs in Kubernetes/k3s.
- Dashboard access is local-first. External access is allowed **only through VPN**. Do not expose the dashboard or Home Assistant API publicly.
- Required supported categories: Zigbee, Shelly, ESPHome, Wi-Fi devices, solar/inverter/battery/energy, and UniFi.
- Device communication uses Home Assistant:
  - **REST API:** retrieve information, send commands and call services.
  - **WebSocket API:** live updates, subscriptions and event monitoring.
- Follow `dashboard-architecture.png`. Confirm its trust boundaries and traffic paths before implementation. If the diagram is unavailable, stop and request it rather than inventing a conflicting architecture.
- The browser must never receive a Home Assistant long-lived access token or other HA credential.
- In Phase 3, HA API traffic stays inside the cluster (decision A8: the dashboard has its own namespace):
  - Browser → dashboard service only.
  - Dashboard backend → Home Assistant service over cluster-internal networking, from the dashboard namespace to the Home Assistant API port only.
  - No browser-to-HA API calls.
  - Do not expose the HA API through Ingress, NodePort, LoadBalancer or a public route for this application.
- Use cluster-internal service DNS. NetworkPolicies on both sides: the dashboard namespace may reach only the Home Assistant API port, and the Home Assistant namespace admits the dashboard namespace on that port only. Verify enforcement.
- Restrict the dashboard route to LAN and VPN paths at the network/ingress layer. VPN is the only permitted remote path.
- Do not assume a second container in the Home Assistant pod is automatically the best design. Inspect the supplied architecture and Helm chart first. Prefer a separate dashboard Deployment/Service unless the approved architecture explicitly requires a sidecar. Document the trade-off.
- Do not modify the Home Assistant Helm release or cluster resources without an approved change plan.
- Decision 2026-11-15: a separate dashboard Deployment, no sidecar (a sidecar shares the pod network namespace and lifecycle). The backend ignores and never logs identity headers.
- Namespace (authoritative, A8): the dashboard's own namespace, not Home Assistant's. Chosen 2026-11-17, running since 2026-11-18, confirmed by the owner 2026-11-23; it replaces the 2026-11-15 choice of the Home Assistant namespace. The full decision is in [docs/phase-2-architecture.md](docs/phase-2-architecture.md#network-architecture). Forward auth was replaced by the backend's own OIDC sign-in (A5, 2026-11-17).

### 2.7 Configurable layout and controls (added 2026-11-15)

- Heating has the same temperature control as the AC: on/off plus a target temperature with the same scale, step buttons and current-versus-target display. A heating source without a settable target shows on/off only and says why; never a fake setpoint.
- Rooms can be reordered within a floor and moved to another floor from the UI, with no code or config-file change (example: after a house move the office is on another floor).
- Floors can be added, renamed and removed from the UI and accept free-text labels (example: "Attic"). A floor can only be removed once it is empty, and one floor always remains; rooms are never deleted with a floor. Removing a room asks for a second tap.
- The home screen opens on the ground floor: the lowest level from 0 up in Home Assistant with a room indoors, or without levels the first floor in the household's order with a room indoors.
- The floor plan is generated from the configured floors and rooms, so it stays correct after a change. It is a schematic, not a to-scale drawing.
- Floor and room editing opens from an "Edit" button to the right of the floor plan, in the same style and layout as the adjacent controls.
- Dashboard cards (music, weather and the others) can be reordered, removed and restored. An "Edit layout" button sits directly left of the language button. Removed cards stay available in edit mode and a reset restores the default layout.
- Every reorder or move works with buttons by touch, keyboard and screen reader. Drag and drop is optional and never the only way.
- Added 2026-12-26 after the owner's review of the screens:
  - A floor can be arranged by hand: rooms get a place and size on a grid seen from above, and parts that are no room of Home Assistant can be added (terrace, balcony, garden, pool, stairs, hallway, carport, shed). "Automatic layout" goes back to the generated plan.
  - The floor plan is drawn as a see-through 3D model.
  - Every home card can go to the left or right column, above or under the floor plan, or to the bottom row. The default stays as it was.
  - The house on the energy screen is arranged by the household as well: the house, extension, sheds, carport, gardens in front and behind, terraces, paths, pool, trees, hedges, battery, generator and solar panels each get a place and size on a grid; panels are chosen per roof, watering per garden, and the drawing can be turned a quarter at a time. The labels and energy lines follow. The automatic layout is the arrangement the drawing always had: a made-up house that holds nothing about a real one.
- Added 2026-12-27, at the owner's request: what is drawn and what is in Home Assistant are one.
  - A part on a floor (all but stairs) can be linked to a Home Assistant area. It is then that area's room, in the same place, with its devices. The area's room moves there; an area of a larger room is taken out of it, so its devices are never in two places.
  - A room has a look: room, garden, terrace, balcony, pool, hallway, carport or shed. Without a choice the name of its area decides, as before. A garden, terrace, balcony, pool or carport is outside, for the lights-outside buttons too; a room or hallway is not; a shed goes by its name.
  - A garden, terrace, path, pool, extension, shed or carport of the house on the energy screen can open a room, and lights up when a lamp there is on. The floor plan and the plot stay two arrangements: one shows a floor, the other the plot.
- User-entered labels are shown as typed in both languages, escaped on output, and never committed, logged or included in fixtures, screenshots or documentation.
- Phase 1 stores this configuration in the browser only. Phase 2 stores it in the dashboard backend so all devices share it. The dashboard does not write to the Home Assistant floor or area registry.

### 2.8 Rooms linked to Home Assistant areas (core, added 2026-11-15)

- Dashboard rooms are the dashboard's own grouping. Each room links to zero or more Home Assistant areas. Home Assistant stays the source of truth for area, device and entity organization; the dashboard only decides how it is grouped and presented.
- Links store the Home Assistant area ID, never the area name. A renamed area keeps working and shows its new name.
- A room shows the entities of its linked areas: entities assigned to the area directly, plus entities that inherit the area from their device. An entity's own area assignment wins over its device's.
- By default only primary, enabled, visible entities of supported domains are shown. Diagnostic, configuration, hidden and disabled entities are left out.
- Individual entities can be included manually (from any area or none) or excluded, per room.
- An area may be linked to more than one room.
- A deleted area leaves the link in place, marked as missing with a configuration warning, until the user removes it. Nothing else in the room breaks.
- The backend uses the WebSocket API for area, floor, device and entity discovery and for live updates, and REST where appropriate for states and service calls. The browser receives normalized data only.
- Area and entity IDs can reveal household details. They live only in the backend's stored configuration, never in the repository, fixtures, logs or screenshots.
- Everything is configured in the dashboard UI (room editor).
- Every entity the dashboard uses is visible and changeable there, so one entity can be swapped for another.
- Not configured means hidden: an element without an entity is simply not shown, with no error.
- Configured but missing means an error: when a configured entity does not exist in Home Assistant, the dashboard shows "entity not found" with the entity ID in place of the element, and in the configuration.

### 2.9 Optional EV charging statistics (added 2026-11-15)

- Optional and disabled by default, independent of the home battery component and in the same visual style.
- No hardcoded entity IDs. In the UI the user picks a Home Assistant entity per statistic: charging status, charging power, session energy, vehicle battery level, session duration and charging cost. Every mapping is optional.
- Pickers list entities from Home Assistant, filtered by fitting domain, device class and unit. Manual entry is not the default.
- Only statistics with a valid mapping are shown, and the user can hide individual statistics. Unavailable or unknown states show as unavailable, never as zero.
- Units come from the entity (W or kW, Wh or kWh, the currency) and are normalized for display. No fixed currency.
- History over selectable periods uses Home Assistant statistics or history where the entity supports it; otherwise the history view is hidden.
- No assumption about a vehicle, charger or integration.
- All configuration happens in the dashboard UI. Any YAML or JSON in planning documents is conceptual; users never edit files.
- The same entity-mapping mechanism serves the other energy components (battery, solar, grid) in Phase 2.

### 2.10 Network views: All, UniFi and Zigbee (added 2026-11-15)

- The existing network screen gets three views: All, UniFi and Zigbee.
- UniFi and Zigbee are independent, optional sources, switched on and configured in the dashboard UI, each with a status (connected and providing data, or not).
- View visibility: both sources give All, UniFi and Zigbee. One source gives that view plus All. No source hides the network screen and its navigation entry. An empty map is never shown.
- All combines the configured sources. Two entries are merged only when Home Assistant itself identifies them as one device; never by name.
- Each device shows its source (badge, colour and text) and its name, status and type where available. Missing fields are omitted, not guessed.
- Home Assistant is the integration layer: no direct calls to a network controller or Zigbee coordinator.
- iPad and desktop show the map. iPhone shows a readable device list instead.

### 2.11 Application settings, child lock and build information (added 2026-11-16)

- A gear button in the top bar opens the application settings: child lock, data sources, backup, diagnostics and about.
- Child lock, because a shared screen can be within reach of small children:
  - Per device. It is stored on the device and never in the shared configuration, so the shared screen can be locked while a phone is not.
  - While locked, looking and switching screens stays possible. Three levels, chosen in the settings: all controls (default), all controls except lights, or settings and editing only. Settings, editing, language and theme are blocked at every level.
  - Unlocking, chosen in the settings: press and hold the lock for 3 seconds (default), or a 4-digit PIN. Wrong PIN tries are delayed. A PIN method without a PIN falls back to hold.
  - It locks again after a set time without touch (1, 2, 5 or 10 minutes, default 2) and then returns to the home screen with sheets and edit modes closed. A "lock now" button exists.
  - A blocked touch says that the dashboard is locked and how to unlock it. Nothing else happens.
  - Actions the lock does not know are blocked while locked (fail closed).
  - It is an accident guard, not a security boundary: it runs in the browser. The documentation recommends the tablet's own app pinning (Guided Access) to keep a child inside the dashboard. A device that can only look is possible since step 10: a person switches off every right of the paired device, and the backend then refuses each of its commands, whatever its browser does.
- Diagnostics: browser, screen size, layout in use, and a pass or fail for each browser feature the application relies on. Since v0.32.0 also what the device measures of itself: opening, the answer to a tap, switching, coming back after a break, and reloads. Script errors are shown on screen, because a tablet has no console.
- About: version, the commit it was built from (with a note when the build had uncommitted changes), whether that commit is a tagged release, and the build date. The version is written in one place. The values are recorded when the image is built; a copy served from a checkout reads them from git.

### 2.12 Music: several speakers, speaker groups and rooms (added 2026-11-16)

An extension of the existing music card, not a separate music application.

- The card adapts to what is playing:
  - Nothing active: the normal idle card, no tabs.
  - One active speaker or group: shown directly, no tabs.
  - Several active: one tab per active speaker or group. Switching tabs never interrupts playback. Tabs follow playback as it starts and stops.
- A compact overview lists every active speaker and group: name, room, status, title, artist and small artwork where available. An item opens its controls. It takes the place of the tabs when switched on in the settings; tabs are the default. Decision 2026-11-16, after the owner saw both on one card: they named the same targets twice.
- Speakers and groups are told apart by icon and text. A member of an active group is not shown as a session of its own while it plays what the group plays.
- Controls for the selected target: play and pause, previous and next, volume, stop casting, status, title, artist, artwork. Only controls the selected player supports are shown.
- Every volume slider stands between a minus and a plus, which change the volume by 1 of 100 (added 2026-12-29).
- While a group plays, each of its speakers has a volume slider of its own under the group's (added 2026-12-25). A speaker that is off or unavailable shows that instead: Home Assistant gives no volume for it.
- A room's screen has the music of its own speakers (added 2026-12-25): what plays, previous, play or pause and next, and the volume of the speakers in that room only. A speaker that plays along with a group is played and paused through that group.
- A speaker without an area in Home Assistant belongs to the room whose area has exactly its name; a scene or script without one to the area its name starts with. An area set in Home Assistant wins.
- Stop casting names its target and affects that speaker or group only. An unavailable speaker or a failed call gives a message, never a broken card.
- Temporary groups: pick several speakers (one by one or a whole room), start playback on them as one target, see the members, change the group volume, dissolve the group. Offered only for speakers that report the grouping capability. Permanent groups are never changed.
- Rooms: a speaker belongs to the dashboard room that shows its entity, through the existing area links and entity rules of section 2.8. There is no second room configuration. A room may hold several speakers and a group may span rooms.
- Settings, in the dashboard only: multi-speaker support on or off, which speakers and groups are managed, display names, a preferred speaker or group, which playback details are shown, and the overview on or off. No entity IDs in code and no manufacturer assumed.
- A managed speaker that no longer exists is reported on the card and in the settings; a speaker that is not managed is simply not shown (same rule as 2.8).
- Home Assistant is the integration layer: entity discovery, live state over WebSocket, media player services for control. No credentials in the browser.

Checked against the Home Assistant source (`cast/media_player.py` and `media_player/const.py` on the `dev` branch, 2026-11-16), because it limits what can be built:

- Google Cast players do not report the grouping capability and have no `join`. Home Assistant cannot create a temporary group of Cast speakers; those groups are made in the Google Home app and appear as their own media player. Temporary grouping therefore works only for integrations that do report it.
- A playing Cast group makes its members report the group's media, and Home Assistant does not expose which speakers belong to a group. The membership is chosen by the user in the settings; nothing is inferred (decided 2026-11-29, step 9).
- For a Cast player `turn_off` quits the casting app, which is what "stop casting" means; `media_stop` only stops the media. Other integrations may differ, so the backend picks the service per player.

### 2.13 First-run setup, sign-in and device pairing (added 2026-11-16)

- A first-run setup walks through: language and theme, the Home Assistant connection, how people sign in, rooms taken from Home Assistant areas, optional features (several speakers, EV charging, network sources) and the child lock. Every step can be skipped and the setup says so. It runs once: there is no way to run it again, because that reads as wiping everything. Instead every choice it offers is in the settings (decision 2026-11-17).
- When it runs: in Phase 1, on a device with no stored configuration. From Phase 2 the configuration lives in the backend, so the installation is set up once; a new device then gets only the device steps (language, theme, child lock, pairing).
- Sign-in is enforced by the backend, never by the browser alone. A login screen in the frontend only would protect nothing. Two modes, no password store of our own:
  - Behind a sign-in proxy: the backend trusts the identity the proxy passes on, and only from that proxy.
  - Home Assistant account: people sign in at Home Assistant with the account they have. Built 2026-12-25 as a server setting (A6, `AUTH_MODE=hass`), tested with Home Assistant 2026.12.3; production uses OIDC.
- Device pairing for a device everyone uses (at first a tablet): the tablet shows a short-lived code, a signed-in person approves it on another device, and the tablet gets its own long-lived session that can be revoked. Reason: on 2026-11-16 the identity provider's login page did not render on the Tablet (Safari 15) and its session ends when the browser closes.
- No access token is typed into the dashboard during setup. The connection uses the token from a Secret, set up on the server (a sign-in at Home Assistant from the setup is parked, 2026-11-18). This keeps the rule that the browser never handles a Home Assistant credential.
- Home Assistant's own sign-in page (2026.12.3) renders on Safari 15's engine, and a test user signs in there (2026-12-25, WebKit 15.0 on Linux). Not tried on the tablet itself; pairing stays the way in for it.

### 2.14 One style for every page (added 2026-11-17)

- Every page a browser can open uses the site's style: the design tokens, light and dark theme and the EN/NL switch. This includes pages the server renders itself: signed out, sign-in failed, not found and errors. None of them is bare HTML or plain text.
- Plain text or JSON is only for responses that are never shown as a page: `/healthz`, the API and requests made by the page's own script.
- A new page or server response for a browser follows this before it ships. Tests check it: every frontend HTML file loads the tokens, and the server's notice pages load the shared stylesheet.

### 2.15 Sheets close with a pull down (added 2026-11-19)

- Every sheet (room, settings, music, setup and the other panels that slide up) shows the iOS-style handle at the top, which suggests that pulling down closes it. That must be true: dragging the sheet down by its handle or header follows the finger, and letting go past a threshold, or with a quick flick, closes it. Otherwise it springs back.
- A pull that starts inside scrolled content scrolls that content; only at its top does a further pull move the sheet, as on iOS.
- Works with touch on Safari 15 and current iPhone Safari, and with a mouse drag on desktop. The close button and Escape stay.
- Respects reduced motion (no spring animation, it simply closes). A sheet that must not be dismissed by accident (an unsaved form, a confirmation, the child lock PIN) asks or ignores the pull instead.

## 3. Proposed technical approach

Validate this proposal against the architecture diagram and older-device compatibility before selecting final technologies.

### 3.1 Frontend

- Use a lightweight frontend with a small dependency footprint; prefer semantic HTML, CSS and progressively enhanced JavaScript/TypeScript.
- Phase 1 is static and mock-driven; it must not make live API calls.
- Componentize room cards, device/status chips, climate controls, energy cards, network nodes, charts and floor-plan layers.
- Use SVG/CSS for diagrams and artwork where practical, with a performance budget. Avoid a heavy 3D engine unless requirements prove it necessary.
- Make floor-plan hotspots touch-friendly and accessible, with text alternatives and a non-artwork navigation path.
- Implement a dedicated compact phone layout rather than scaling down a desktop canvas.

### 3.2 Backend / Home Assistant adapter

- In Phase 2, build a small server-side adapter that owns Home Assistant API communication. Keep credentials out of the browser.
- REST: initial state snapshot, required entity metadata, service calls and command results.
- WebSocket: subscribe to state changes/events and forward only minimal normalized updates required by the UI.
- Reconnect with bounded backoff; handle stale connections, HA restarts, unavailable entities and partial integration outages.
- Validate and allowlist commands, entity access and services. Do not expose an unrestricted generic proxy to the browser.
- Normalize API responses. Never return upstream headers, tokens, internal stack traces or secret-bearing error payloads.
- Use a normalized internal data model so the UI is not coupled to raw HA payloads.
- Keep local runtime configuration out of Git; provide a secret-free example configuration.

### 3.3 Data model and `ha-mcp` discovery

- After explicit permission, use `ha-mcp` to inspect the current minimalist dashboard and relevant device/entity categories.
- Convert findings into a sanitized design inventory. Do not copy raw names, IDs, identifiers, network details or personal information into public files.
- Model rooms, devices, entities, capabilities and relationships separately.
- Use generic public fixture names and synthetic IDs, such as `room_01`, `light_01` and `climate_01`.
- Keep the real UI-ID-to-HA-entity mapping in private runtime configuration or secure server-side storage.
- Represent online, offline, unavailable, unknown, stale and error states explicitly.
- Do not assume every integration exposes identical capabilities.

## 4. Phase 0: Preparation and discovery

Closed: approved 2026-11-15. Status of everything since lives in the milestone tracker (section 11).

Planning/discovery only. This phase does not authorize implementation or live-system changes.

### Tasks

- [x] Confirm all four design screenshots are available to Claude Code as local reference assets. Supplied 2026-11-15 (section 12).
- [x] Confirm `dashboard-architecture.png` is available and review it. Replaced by an equivalent diagram, redrawn in `docs/architecture.md`.
- [x] Review repository contents and Git history for accidental secrets before use. Audit 2026-11-23 (`docs/security-and-privacy.md`).
- [x] Define public-repository safety baseline: `.gitignore`, secret scanning, dependency scanning, safe logging and sanitized fixtures. `scripts/privacy-check.mjs` in every verify; Renovate for dependencies.
- [x] Select a lightweight stack after checking Safari 15 compatibility. Dependency-free frontend, small Node backend (section 3).
- [x] Review current HA Helm chart and namespace layout read-only; do not modify. Read-only, for the preview.
- [x] Prepare a sanitized `ha-mcp` discovery checklist; do not export raw inventory. Every discovery recorded as counts and key names only.
- [x] Define measurable performance budgets and repeatable test procedures. Done 2026-11-30 (`docs/device-testing.md`, performance budgets and the per-check results record).
- [x] Agree how explicit approvals will be recorded. The approval log in section 11.

### Exit criteria

- Architecture diagram and reference assets are available and understood.
- Compatibility and security approach is documented.
- No secrets or household-identifying data have entered the repository.
- User explicitly approves starting Phase 1.

## 5. Phase 1: Design and artwork (mocked)

Closed: the owner moved on to Phase 2 on 2026-11-15. Open items below need the owner's judgement or the devices (`docs/device-testing.md`).

**Goal:** reproduce the four reference screens as closely as practical using synthetic data. No live Home Assistant calls or controls.

### 5.1 Discovery and visual specification

- [x] Extract layout, hierarchy, spacing, typography, color tokens, card styles, shadows, borders and interaction patterns from all four screenshots.
- [x] Review architecture diagram for context, without implementing the live architecture.
- [x] After explicit permission, use `ha-mcp` to inspect only the current minimalist dashboard's relevant room/device/entity categories.
- [x] Create a sanitized design inventory; exclude raw names, IDs, device identifiers, network details and personal data.
- [x] Map sanitized categories to generic room/device/entity fixture IDs.
- [x] Define floor-plan geometry only after the home layout is separately provided and approved. Use abstract/generic geometry in public assets. Decision 2026-11-15: generated from the configured rooms, no real floor plan.

### 5.2 Reproduce all four screens

- [x] **Screen A: Room detail:** room header, temperature/occupancy, status chips, climate/heating controls, lighting availability, motion timeline and power/switch card.
- [x] **Screen B: Network:** network summary, topology map, node/device cards, connectivity status, active traffic and synthetic WAN diagnostics.
- [x] **Screen C: Energy/property overview:** isometric property artwork, solar production, battery state, energy balance, consumption and energy insight cards.
- [x] **Screen D: Whole-home overview:** floor-plan artwork, room states, occupancy/movement, door/window status, light/climate summaries, irrigation and approved dashboard categories.
- [x] Match the visual character of the screenshots while replacing all German text with English/Dutch.
- [x] Use synthetic values and generic labels. Do not embed real home imagery, maps, coordinates, personal names or unique device identifiers in public mock assets.

### 5.3 Interactive floor plan

- [x] Build a layered/isometric floor plan matching the approved home layout once supplied. Generated from the configured floors and rooms instead (2026-11-15).
- [x] Make room regions and device markers selectable with practical touch targets.
- [x] Show selected, active, warning, offline and unavailable states.
- [x] Provide equivalent list/card navigation for accessibility and phone use.
- [x] Keep proportions and labels crisp on iPad/desktop.
- [x] On iPhone-width layouts, hide the large artwork entirely and show compact room cards/navigation. Never show a tiny scaled floor plan.

### 5.4 Language and theme

- [x] Implement English and Dutch translation dictionaries.
- [x] Add Language/Taal control with flag + EN and flag + NL choices.
- [x] Verify every visible string changes instantly without reload/loading state.
- [x] Implement Manual, Automatic (mock sun state) and Off theme modes.
- [x] Provide Light/Dark choice when Manual is selected.
- [x] Demonstrate Automatic switching with mock sun-up/sun-down states.
- [x] Audit contrast and readability of cards, charts, borders, controls and status states in both themes.

### 5.5 Responsive and performance

- [x] Define tablet/desktop and narrow-phone layouts.
- [x] Test the tablet's and the phone's logical viewport sizes. With live data in a desktop browser, 2026-12-25: 1024 x 768, 768 x 1024, 390 x 844 and 844 x 390, every screen; nothing cut off, nothing scrolls sideways.
- [ ] Test iPad portrait/landscape and iPhone portrait. Both in Safari on a simulated one (2026-12-25), the phone also on its side, with holding to unlock, dimming, pulling a sheet closed and following a new release. Open: the real tablet with its older Safari, and the real phone.
- [x] Avoid unnecessary animation and respect reduced-motion preferences.
- [x] Keep charts/artwork lightweight and avoid large runtime bundles.
- [x] Check keyboard navigation, visible focus, accessible names and touch targets.

### 5.6 Configurable layout and controls (mocked)

- [x] Heating target temperature control matching the AC control.
- [x] Reorder rooms within a floor and move rooms between floors.
- [x] Add, rename and remove floors, from an "Edit" button right of the floor plan.
- [x] Generate the floor plan from the configured floors and rooms.
- [x] "Edit layout" button left of the language button: reorder, remove and restore cards, reset to default.
- [x] Persist the configuration in browser storage, with no network calls.

### 5.7 Area links, EV charging and network views (mocked)

- [x] Room editor: link synthetic areas to a room (several per room), list the discovered entities, include and exclude entities, show a missing-area warning.
- [x] Optional EV charging card with mock data, off by default, with entity pickers over synthetic entities and per-statistic visibility.
- [x] Network views All, UniFi and Zigbee with mock devices, and settings to switch each source on or off (both, one, neither).

### 5.8 Shared screen readiness (added 2026-11-16)

- [x] Application settings behind a gear button, replacing the separate data sources sheet.
- [x] Child lock as in 2.11, per device. (Unit tests and browser check; not yet on the real tablet.)
- [x] About with version and commit, diagnostics, and an on-screen error display.
- [x] A test server for the internal network (`scripts/serve.py`) and a device checklist (`docs/device-testing.md`).

Accepted when: with the lock on, no control at the chosen level reacts while every screen can still be viewed; hold and PIN both unlock; the lock returns after the idle time; the lock is not part of the exported configuration; and the about section shows the commit of the build.

### 5.9 Music with several speakers (mocked, added 2026-11-16)

- [x] Music card for no, one and several active speakers, with dynamic tabs.
- [x] Compact overview of active speakers and groups.
- [x] Synthetic speakers with different capabilities, a permanent group and its members, and an unavailable speaker.
- [x] Stop casting for the selected target only.
- [x] Temporary grouping sheet with selection per speaker and per room, offered only where the capability exists.
- [x] Room names from the existing room configuration.
- [x] Settings section for everything in 2.12.
- [x] A room that has music playing says so on the floor plan and in the room list.

Mock decisions: group members are chosen in the settings (Home Assistant does not expose them); a temporary group is led by its first speaker and dissolving it stops the others; with multi-speaker support off the card follows the preferred speaker only; the stop button carries the target's name. (Unit tests and browser check; not on real speakers or the real tablet.)

Accepted when: the tabs and the overview follow playback without a reload; a group hides its members only while they play the same thing; stopping or grouping one target leaves the others untouched; a speaker without a capability shows no control for it; and a managed speaker that does not exist is reported.

### 5.10 First-run setup (mocked, added 2026-11-16)

- [x] Setup on a clean device, with the six steps of 2.13, skippable and resumable after a reload. Everything it offers is also in the settings; a test keeps the two in step.
- [x] Connection, sign-in and pairing steps as designs, each labelled as a demo that connects to nothing and protects nothing.
- [x] Rooms, optional features and child lock steps change the real configuration.

(Unit tests and browser check; not on the real tablet.)

### Phase 1 deliverables

- Static mockup/prototype with no live HA calls.
- Four reproduced dashboard screens.
- English/Dutch instant language switching.
- Manual/Automatic/Off theme setting with readable light/dark themes.
- Responsive phone layout that hides the large artwork.
- Sanitized mock data and generic assets only.
- Design notes, component inventory and Phase 1 test report.

### Phase 1 acceptance criteria

- [x] Four screens are recognizably faithful to supplied references. (The owner compared all four with them on 2026-12-26; the points from that review are built and their pictures approved the same day.)
- [x] No German UI text remains. (Unit test.)
- [x] English/Dutch switching updates all visible text instantly. (Unit test for key parity and complete rendering; browser check.)
- [x] All three theme modes work; both themes are readable. (Unit tests for the resolver and for WCAG AA contrast; browser check.)
- [x] iPhone layout does not display tiny floor-plan artwork. (Unit test; browser check at 390 x 844.)
- [x] iPad and desktop show usable large artwork. (Browser check at 1024 x 768, 768 x 1024 and 1440 x 1000; not on a real iPad.)
- [x] Heating target temperature can be set the same way as the AC. (Unit tests; browser check.)
- [x] Using only the UI, a floor named "Attic" can be added and a room moved onto it; both survive a reload. (Browser check.)
- [x] Cards can be reordered, removed, restored and reset; the result survives a reload. (Unit test; browser check.)
- [x] All edit actions work by touch and by keyboard without dragging. (Every control is a button, select or text field and nothing needs dragging; keyboard checked in the browser. By touch in Safari on a simulated iPad, 2026-12-25: cards moved, hidden and put back; a room moved up and to another floor; a floor added, named and removed.)
- [x] A room can be linked to two mock areas and its entity list follows; a deleted mock area shows a warning. (Unit tests; browser check.)
- [x] The EV card is off by default; after enabling and mapping entities it shows only the mapped statistics. (Unit tests; browser check.)
- [x] Network views follow the configured sources; with neither source the network screen is hidden. (Unit tests; browser check.)
- [x] No live HA calls or credentials are present. (At Phase 1: Content-Security-Policy `connect-src 'none'`; privacy check. Since Phase 2 the page allows `connect-src 'self'` to reach its own backend; the demo mode refuses any Home Assistant setting.)
- [x] Public-repository privacy review passes. (`scripts/privacy-check.mjs` and a manual review.)
- [x] User explicitly approves Phase 1 before Phase 2.

## 6. Phase 2: Functional local web application

**Goal:** connect the approved Phase 1 interface to Home Assistant and operate locally on a PC. No Kubernetes deployment in this phase.

Architecture and breakdown, approved 2026-11-17: [docs/phase-2-architecture.md](docs/phase-2-architecture.md). Step status: the milestone tracker in section 11.

Implementation status lives in one place: the milestone tracker in section 11. The lists below are the scope of each part; a ticked item is built and tested, an open item names where it is handled.

### 6.1 Integration design

- [x] Architecture diagram and trust boundaries (`docs/architecture.md`, `docs/phase-2-architecture.md`).
- [x] Backend adapter contract and normalized UI data model (`app/frontend/js/live.js`, `energy-live.js`, `network-live.js`).
- [x] WebSocket subscriptions and events for live updates (`READ`, `REGISTRY_EVENTS` in `app/backend/ha.js`). There is no REST path: the backend reads everything over the WebSocket.
- [x] Entity domains the dashboard shows (`kindOf` in `live.js`).
- [x] Allowlist of services and command payloads: step 10, approved 2026-12-17, on since 2026-12-24.
- [x] Unavailable, unknown, stale, offline and odd states (step 7 robustness tests in `tests/unit/live.test.js`, `tests/backend/network.test.js`).
- [x] No Home Assistant credential reaches the browser (tests in `tests/backend/ha.test.js`).

### 6.2 Backend reads and commands

- [x] Initial snapshot through the backend (`/api/ha/registry`, `/api/ha/states`, `/api/ha/energy`, `/api/ha/network`).
- [x] Allowlisted service calls, request validation, refusing unsupported entity and service combinations and read-only entities, safe results: step 10 (`tests/backend/commands.test.js`).
- [x] Home Assistant timeouts and restarts: command timeout, reconnect with backoff, every state again after a reconnect (`tests/backend/ha.test.js`).
- [x] Logs carry neither the token nor the Home Assistant address (tested); states and pictures are never logged.

### 6.3 WebSocket implementation

- [x] One backend-owned connection, authenticated server-side, subscribing only to `READ`.
- [x] Minimal normalized updates to the browser, batched every 0.5 s.
- [x] Reconnect after a network interruption or a Home Assistant restart, without duplicate subscriptions (tested).
- [x] Language and theme changes are client-side and never touch the connection.

### 6.4 Integration coverage

- [x] Entities are handled by domain and device class, so Zigbee, Shelly, ESPHome and Wi-Fi devices need nothing per integration.
- [x] Solar, inverter, battery and energy (step 7). UniFi and Zigbee network (step 8).
- [x] A missing integration or capability leaves its part out (tests per step).

### 6.5 Local operation and testing

- [x] Secret-free sample configuration, local run, build and test commands (`README.md`, `docs/deployment.md`).
- [x] Initial loading, live updates and reconnection, against the fake Home Assistant.
- [x] Browser traffic goes to the dashboard backend only (`connect-src 'self'` in the page's policy).
- [x] Each control and its failure path: step 10. Every control tapped against a fake Home Assistant; on real devices lamps, heating, air conditioning and a speaker group (2026-12-24 and 25).
- [x] English, Dutch, Light and Dark with live data: every screen in production, in a desktop browser (2026-12-25). Automatic follows the sun state.
- [ ] The same on the tablet and the phone: `docs/device-testing.md`.
- [ ] Load time, memory, latency and long-session stability on the devices: `docs/device-testing.md`. The device measures these itself since v0.32.0 (Settings, Maintenance), except memory; open: reading them on the tablet and the phone. 24 hours on the tablet passed (2026-12-29).

### 6.6 Configurable layout and controls

- [x] Floor, room and card configuration in the backend, shared, validated and size-limited (step 5).
- [x] Export and import as a file; the UI is the only editor.
- [x] Heating mapped to climate entities with a settable target.
- [x] Floors and rooms default from Home Assistant floors and areas; no writes to the registry.
- [x] Per entity: read-only and ignore when unavailable (2026-11-26). Four distinct cases: visible and controllable (from step 10), visible but read-only, ignored while unavailable (greyed, no warning), temporarily unavailable (amber, counted). Read-only is enforced in the browser today and must be enforced by the backend in step 10.

### 6.7 Area links, EV charging and network views

- [x] Registry discovery with update subscriptions; an entity's area through its device.
- [x] Room-to-area links, inclusions and exclusions in the backend; missing areas are reported.
- [ ] EV: live statistics. Parked (2026-12-03): no charger in Home Assistant yet. Demo only: since v0.34.5 a live house gets no card, no settings and no offer of one, because the sensors to choose from were the demo's.
- [x] Network from UniFi and ZHA through Home Assistant, checked against what each integration really exposes (step 8).

### 6.8 Music with several speakers (step 9)

Step 9 has its own approval, separate from the Phase 2 approval: given 2026-11-27, read-only; design approved and built 2026-11-29. Status in the milestone tracker.

- [x] Media player discovery and live state for the managed players, with each player's real capabilities.
- [x] Group membership chosen by the user (the settings already have the picker); nothing inferred: the cast integration does not report members.
- Design: `docs/phase-2-architecture.md`, step 9.
- [x] Permanent groups (Cast groups) shown as groups. Temporary grouping left out: checked 2026-11-29, no player here reports `join` or `unjoin`, and Home Assistant's cast integration supports neither. Google Cast limits stated plainly in the screen and the docs.
- [x] Correct room assignment (through the area links) and unavailable speakers shown as such, without controls.
- [x] Independent stop and playback per player, chosen by capability: built and sent since step 10. On a real Cast group: pause, play, volume, next and previous; on two real speakers playing at once: pausing and stopping one left the other playing (2026-12-25).
- [x] Test single speakers and groups, missing metadata and speakers that disconnect.

### 6.9 Sign-in, pairing and setup

Built (milestones 2, 3 and 5); verification status in the milestone tracker.

- [x] Backend sessions, OIDC sign-in by the backend (decision 2026-11-17, replacing proxy headers and the Home Assistant account sign-in).
- [x] Device pairing: short-lived code, approval by a signed-in person, long-lived revocable device session, paired devices in the settings; a removed device is refused on its next request.
- [x] Setup once per installation in the backend.
- [x] Per-device setup steps (2026-12-03): a device that finds the household already set up gets two steps of its own, language and theme, then the child lock (a paired tablet skips that one since v0.23.0, its lock is always on); they stay on the device and the household configuration is not saved again.
- [x] Threat review before use outside the local network: section 7.4, approved by the owner 2026-12-21.
- [x] Signed-out, sign-in-failed, not-found and error pages in the site's style with EN/NL (2.14).
- [x] Sheets close with a pull down on the handle (2.15). Still to check on the devices (`docs/device-testing.md`).

### Phase 2 deliverables

- Functional local web application.
- Server-side REST/WebSocket adapter.
- Sanitized configuration and setup documentation.
- Automated tests and manual device test report.
- Performance and privacy review.
- No Kubernetes deployment or Helm modification.

### Phase 2 acceptance criteria

- [x] Approved controls operate intended HA entities through REST/service calls. Lamps, heating, air conditioning and a speaker group: yes, on real devices, stop casting included (2026-12-24 and 25).
- [x] Live state changes arrive through WebSocket without page reload. Tested; running in the preview.
- [x] No HA credentials are exposed to browser code, storage or network responses. Tests, the allowlist filter and the image scans.
- [x] Required integration categories work or have documented limitations. Steps 4 to 9, limits in `docs/phase-2-architecture.md`.
- [ ] Tablet and phone usability/performance tests pass.
- [x] Language and theme behavior pass with live state. Checked in production, 2026-12-25; on the tablet and phone in section 6.5.
- [x] Local setup is repeatable without committing secrets. `README.md`, `docs/deployment.md`.
- [x] Public-repository privacy review passes. Audit 2026-11-23, images rescanned 2026-11-29.
- [ ] User explicitly approves Phase 2 before Phase 3. Overtaken: the owner approved Phase 3 and the production rollout on 2026-12-21 (approval log), with the device checks still open.

## 7. Phase 3: Kubernetes/k3s cluster deployment

**Goal:** deploy the approved application in the existing cluster with strict internal HA API access.

### 7.0 Early preview deployment (approved 2026-11-15)

The purpose is testing on the real iPad as early as possible. This is the only approved part of Phase 3.

- Stage 1 (2026-11-16 to 2026-11-18, history): the demo (synthetic data, no token), behind the identity provider, to check that the login works in Safari 15. Replaced by stage 2.
- Stage 2 (current): the live backend with the Home Assistant token as a sealed secret. Started early, read-only only: the owner approved connecting the preview to the live instance on 2026-11-18 (Phase 2 step 4). Commands stay off until step 10 and its own approval.
- Image: built by a manually dispatched workflow in this repository and published to the GitHub container registry.
- Rollout: a chart in a separate, private Helm repository. Nothing changes in the cluster until the owner merges it.
- State 2026-11-23 (checked read-only in the cluster): no demo runs in the cluster any more. The one deployment is the preview in live, read-only mode, behind OIDC, in its own namespace. The public artifacts are the repository and the image, which starts in demo mode by default.
- The preview approval is not an approval for production. Since 2026-11-29 a standing permission covers releasing to the preview: merging, a version, a GitHub release, the image, and the image pin in the dashboard's chart. Every other chart or cluster change, the security test pod, turning on commands and production each need their own approval (section 11, approval boundaries).

### 7.1 Pre-deployment review

- [x] Inspect cluster and HA Helm release read-only. For the preview, 2026-11-15 to 2026-11-23.
- [x] Confirm namespace, service names, ports, ingress exposure, NetworkPolicy support and storage needs. Decision A8 and the network section of `docs/phase-2-architecture.md`.
- [x] Review architecture diagram and verify traffic paths. `docs/phase-2-architecture.md`.
- [x] Choose separate Deployment/Service versus sidecar only after documenting the decision. A separate Deployment (2026-11-15).
- [x] Prepare change plan covering resources, rollback, downtime risk and verification. Covered by 7.5 (2026-12-21).
- [x] Obtain explicit approval before cluster/Helm changes. The owner's go for production, 2026-12-21.

### 7.2 Container and CI

- [x] Create minimal reproducible Dockerfile using supported base image. `Containerfile`, pinned by digest.
- [x] Use multi-stage builds where useful; run as non-root; minimize image contents. Two stages, runtime dependencies only, user 101.
- [x] Never bake credentials, private config or household data into image layers. Every published image scanned (2026-11-23 and 2026-11-29).
- [x] Add safe health/readiness endpoints. `/healthz`.
- [x] Add CI for linting, unit/integration tests, build verification, dependency checks and secret scanning. Since 2026-11-30: `npm audit` and an image build with a health check on every pull request.
- [x] Ensure CI logs/artifacts do not expose secrets or identifying data. CI logs checked 2026-11-23.
- [x] Publish image/release to public GitHub repository only after approval. Preview releases under the standing permission of 2026-11-29.
- [x] Pin dependencies/base images appropriately and document updates. Lockfile, base image by digest, Renovate.
- [x] Generate SBOM and scan built image where practical. Since 2026-11-30, in the image workflow: an SBOM artifact and a scan that fails on a critical finding.

### 7.3 Kubernetes deployment

- [x] Add dashboard Deployment and ClusterIP Service in the dashboard's own namespace (A8). The preview, since 2026-11-15.
- [x] Keep HA API endpoint cluster-internal, reachable from the dashboard namespace on its API port only. Home Assistant admits the dashboard namespace on its API port; enforcement is proven in 7.4.
- [x] Configure backend-to-HA communication using internal service DNS.
- [x] Keep HA credentials in operator-managed Kubernetes Secret or approved external secret manager; never commit Secret values. A sealed Secret; the dashboard has its own token since 2026-11-27.
- [x] Inject secrets only into backend container that requires them.
- [x] Never pass HA credentials to frontend assets or browser responses. Tested.
- [x] Default-deny NetworkPolicy in the dashboard namespace; allow only the backend to Home Assistant's API port, DNS and the identity provider, and clients to the dashboard. Enforcement is proven in 7.4, not assumed from the configuration. 2026-12-21: default deny in both directions; out only to DNS, the identity provider and Home Assistant's API port; in only from the ingress controller and the uptime monitor. Enforcement proven 2026-12-03 (7.4), unchanged since.
- [x] No browser traffic to Home Assistant: the page allows connections to its own origin only (`connect-src 'self'`); keep it that way.
- [x] Verify there is no public Ingress, NodePort or LoadBalancer path to HA API. 2026-12-21: Home Assistant's Services are cluster-internal only; this application adds no route to it; from outside, Home Assistant is refused without VPN (tested 2026-12-03, 7.4).
- [x] Restrict dashboard access to LAN and VPN paths only. A LAN and VPN allow-list on the route; tested from outside on 2026-12-03 (7.4), unchanged since.
- [x] Add resource requests/limits, probes, security context and graceful shutdown. Live 2026-12-21: requests and limits, liveness and readiness probes, non-root with a read-only root file system, every capability dropped and the default seccomp profile; on SIGTERM the backend finishes open requests within the grace period.
- [x] Avoid persistent storage unless a documented requirement justifies it. One volume for the household configuration, paired devices and sessions (steps 3 and 5); on network storage since 2026-12-21, so the pod can run on any worker (owner's choice; sign-in now also needs that storage).
- [x] Do not add a second container to the HA pod or edit the HA Helm chart until architecture review explicitly approves it. Kept: the dashboard is its own Deployment and changes nothing in Home Assistant's chart.

### 7.4 Security review and fixes (gate before production, added 2026-11-23)

A full security review of the finished application, after step 10 (commands) is built, before commands are turned on in the preview (owner, 2026-12-17) and before any production rollout. Its goal is to catch as much as possible, not to confirm what is expected. Production waits until it is done and its findings are fixed or accepted by the owner.

Scope: frontend, backend, image, chart, CI, git history and the running preview. Every item names how it is checked; "reviewed by reading" alone does not pass an item that a tool or a test can check.

Credentials and data leaks

- [x] No Home Assistant token, session id, OIDC secret or Home Assistant address reaches the browser: page source, scripts, `localStorage`, cookies readable by script, API responses, the live stream, error pages. Checked by a test that scans every API response and stream event for the test token and the fake Home Assistant's address. Done 2026-12-20: `tests/backend/leak-scan.test.js` scans every API answer and stream event, for a person and a tablet.
- [x] Every state attribute that can carry a credential is filtered (`entity_picture*`, `access_token`, URLs with a `token` parameter), checked against the Home Assistant source of the running version for every domain the dashboard shows. Done 2026-12-20: a per-domain allowlist of attributes; the live states had no value with a token or URL (counts only).
- [x] Logs, diagnostics and the exported configuration hold no credential, identity header or Home Assistant address. Logs: tested. Diagnostics and the export: tested since 2026-12-21 (`tests/unit/export-diag-leak.test.js`): fields outside the schema are dropped at every level on load, import and export, and the diagnostics show only what the browser reports about itself.
- [x] Secret scan of the full git history of every branch (gitleaks or equivalent), the CI logs, and every published image, not only the deployed one. Done 2026-12-20: gitleaks over every commit on every branch, the CI logs since the last scan, and a Trivy secret scan of every published image tag: none found.

Injection and input handling

- [x] Command injection: service calls are built only from the allow-list (A4); entity ids, services and fields are validated against it and against the entity's real capabilities; nothing from a request becomes a service name, a domain or an unchecked field. A test tries every endpoint with crafted ids, domains and nested payloads. Done 2026-12-20: one fixed table and strict schemas, `tests/backend/commands.test.js`.
- [x] No shell, `eval`, `Function` or dynamic `import` on request data (checked by a lint rule and a search). Done 2026-12-20: a search found none; lint forbids eval, string timers, `Function` and `javascript:` URLs.
- [x] Cross-site scripting: every user label and every Home Assistant name is escaped; no `innerHTML` with unescaped data; the Content-Security-Policy stays without `unsafe-inline` and `unsafe-eval`. A test renders hostile names in every view. Done 2026-12-20: `tests/unit/render.test.js` renders every view with hostile names, escaped once.
- [x] Prototype pollution and oversized input: `__proto__`, `constructor` and deep or huge JSON in the configuration, pairing and command bodies are refused. Done 2026-12-20: `tests/backend/leak-scan.test.js` (`__proto__`) and the body size tests.
- [x] Path traversal in static files, header injection in redirects and cookies, open redirects in the sign-in flow. Done 2026-12-20: traversal tested (`server.test.js`); redirects are fixed paths; cookie values are made by the backend.
- [x] No server-side request forgery: the backend never connects to an address taken from a request. Done 2026-12-20: pictures and camera images only from Home Assistant's own address, ids checked (`avatar.test.js`, `camera.test.js`).

Authentication, sessions and authorization

- [x] An authorization matrix test: every route for no session, an expired or revoked session, a paired device and a person, including commands. Done 2026-12-01 (`tests/backend/authorization.test.js`, with a check that no API route escapes it; expired, forged and removed sessions in `tests/backend/auth.test.js`).
- [x] Cross-site requests (CSRF): every state-changing route refuses a foreign origin; cookies stay `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`. Done 2026-12-20: Origin checked on every state-changing route; cookies checked live.
- [x] OIDC: state, nonce, PKCE and the fixed redirect URI cannot be bypassed; session fixation is not possible. Done 2026-12-20: tested (`auth.test.js`) and seen on the live sign-in redirect; a new session id at every sign-in.
- [x] Pairing: guessing is rate limited, codes expire, a device cannot approve or remove devices. Tested. The anonymous-flood item was accepted by the owner on 2026-12-21 (report private).
- [x] Revocation and expiry end every open stream at once. Done 2026-12-20: `auth.test.js`, `streams.test.js`.

Denial of service

- [x] Limits on streams per session, pending logins and pairings, body sizes and command rate; checked by tests that exceed each. Done 2026-12-20: streams also per session or tablet; each limit has a test.

Supply chain and platform

- [x] Dependency audit (`npm audit`) and an image scan (Trivy or Grype) with no open high or critical issue; base image and dependencies pinned; an SBOM generated. Done 2026-12-20: production dependencies 0, image 0; base image and dependencies pinned; an SBOM kept with the report.
- [x] NetworkPolicy enforcement proven with a test pod (needs approval): the dashboard reaches only DNS, the identity provider and the Home Assistant API port; nothing else in the cluster reaches the dashboard. In-cluster part done 2026-12-03 with the owner's approval (report private): enforced. The checks from outside the LAN followed the same day.
- [x] Proof that the LAN and VPN restriction on the route holds for traffic from outside; if it does not, a working alternative. Done 2026-12-03 from the owner's phone: refused without VPN, open with VPN; no route through an in-cluster tunnel that forwards public traffic serves the dashboard or Home Assistant. Such a route would bypass lan-only (its allow list includes the pod network, where the tunnel's traffic comes from), so none may be added for either without a review. The VPN is the intended way in and is not affected.
- [x] Pod Security `restricted`, read-only root filesystem, no service account token, the token mounted read-only. Done 2026-12-20: checked in the rendered chart.

Result

- [x] The full report (method, findings, severity, how each was found and fixed) is kept outside the repository, with the owner. It never goes into git, an issue, a pull request or a CI log. Done 2026-12-20.
- [x] Each finding fixed in its own pull request with a test that fails before the fix, or accepted in writing by the owner. A fix's pull request describes the change, not the weakness: no reproduction steps, payloads or affected versions. Fixes: done, #101 to #110. The remaining low and info items were accepted in writing by the owner on 2026-12-21.
- [x] No open critical or high finding. Done 2026-12-20, on `main` and in release v0.16.0.
- [x] The owner approves the report. Only then may 7.5 end in a production rollout. Approved 2026-12-21.
- [x] A short public summary in `docs/security-and-privacy.md`: not doing (owner, 2026-12-26). This plan already records that the review was done and approved, and that no critical or high finding is open; the report itself stays outside the repository.

### 7.5 Verification and rollback

- [x] Deploy to test context first if available. The preview was the test context (2026-11-15 to 2026-12-21); production is the same deployment.
- [x] Verify dashboard availability from LAN. 2026-12-21: the health check and the sign-in redirect answer.
- [x] Verify remote access works only while connected to VPN. Tested from the owner's phone on 2026-12-03 (7.4); the route and its LAN and VPN restriction are unchanged since (checked in git and live, 2026-12-21).
- [x] Verify access from outside LAN/VPN is blocked. As above.
- [x] Verify browser cannot reach HA API directly. Every page sets `connect-src 'self'` (checked live, 2026-12-21).
- [x] Verify HA API traffic stays inside the cluster and only between the two namespaces, using NetworkPolicy and observed traffic. Enforcement proven 2026-12-03 (7.4), policies unchanged since; observed 2026-12-21: the backend's only outbound connection is Home Assistant's API, its only inbound one the ingress controller.
- [x] Verify WebSocket updates and REST commands in-cluster. Live updates: working, and reconnect after both restarts below (2026-12-21). Commands: on since 2026-12-24, verified on real lamps, heating and air conditioning; during a Home Assistant restart they are refused and nothing is sent (2026-12-25).
- [x] Verify secrets absent from Git, image layers, logs, browser assets and CI artifacts. Scans of the git history, every published image and the CI logs, 2026-12-20 (7.4).
- [x] Test pod restart, HA restart, node rescheduling and reconnect behavior. 2026-12-21: a pod restart gives about 15 seconds of unavailability, then it is back with its data; after a Home Assistant restart the backend reconnected by itself within a minute, its health check up throughout; with the data on network storage the pod restarted on another worker, with its data.
- [x] Document rollback and test it where practical. In the chart's README: revert the release's image pin. Dry run: consecutive releases differ only in the image digest and share one data format. Not run for real (owner's choice: it would bring a fixed finding back for a few minutes).
- [x] Security review (7.4) done and approved by the owner. 2026-12-21.
- [x] Obtain explicit approval before production rollout. The owner's go, 2026-12-21; commands followed on 2026-12-24.

### 7.6 Feature verification in the cluster

- [x] Room-to-area discovery and live updates work through the in-cluster backend. In production, 2026-12-24 and 25: the rooms and their devices from Home Assistant's areas, and each switched lamp on the screen within a second.
- [ ] EV charging and the network views are tested against the deployment on the tablet and phone.
- [ ] Music: several speakers and groups on the tablet and phone, including speakers that disconnect, become unavailable or stop, and proof that stopping or grouping one target leaves the others playing. On a computer, with real speakers: stopping one left the other playing, and unavailable speakers are shown as such (2026-12-25). Open: the tablet and the phone.

### Phase 3 deliverables

- Dockerfile and build instructions.
- CI workflow and test/security checks.
- Public image/release, if approved.
- Kubernetes manifests or approved Helm changes.
- Network policy and access-control configuration.
- Deployment, verification and rollback documentation.
- Final security/privacy and device compatibility report.

### Phase 3 acceptance criteria

- [x] Dashboard runs reliably in k3s. The preview since 2026-11-15, production since 2026-12-21; restart, Home Assistant restart and rescheduling tested (7.5).
- [x] Browser accesses only dashboard service. `connect-src 'self'` on every page (7.5).
- [x] Dashboard backend accesses HA through in-cluster networking only. Internal service DNS; observed traffic 2026-12-21 (7.5).
- [x] HA API is not exposed outside the cluster or through public ingress; inside the cluster only the dashboard namespace reaches it for this application. See 7.3 and 7.5.
- [x] Remote dashboard access is possible only over VPN. Tested 2026-12-03 (7.4); route unchanged (7.5).
- [x] No credentials or household-identifying data in public repo, image, logs or CI. Scans of 2026-12-20 (7.4) and the privacy check in `scripts/verify.sh`.
- [x] CI tests and security checks pass. CI and the image workflow green for v0.16.0 (2026-12-20); `scripts/verify.sh` passes.
- [x] Security review (7.4) approved, no open critical or high finding.
- [x] Rollback procedure is documented and verified. Documented in the chart's README; verified by a dry run, not a real revert (owner's choice, 7.5).
- [x] User explicitly approves production deployment. 2026-12-21.

## 8. Cross-phase quality gates

### Privacy and security

- [x] No secrets, personal information or household-identifying information in tracked files or Git history. Audit 2026-11-23; the privacy check in every verify.
- [x] No sensitive values in logs, screenshots, recordings, CI artifacts, container layers or error responses. Audit 2026-11-23, images rescanned 2026-11-29.
- [x] Secret scanning and dependency scanning pass. Privacy check in every verify; `npm audit` 0 vulnerabilities on 2026-12-31.
- [x] Public fixtures/screenshots are synthetic and sanitized.
- [x] Browser never receives HA credentials. Tested.
- [x] Access boundaries match approved architecture. Checked in production, 2026-12-25: without a session every API route answers 401 and every page leads to the sign-in; a paired tablet gets 403 for managing devices, changing settings and what waits for the household PIN; from the running pod only the Home Assistant API port opens, while the internet, the Kubernetes API and another application are refused, so the cluster does enforce the NetworkPolicy.

### Accessibility and usability

- [x] Typography and contrast readable in light and dark themes. Automated contrast tests (`tests/unit/contrast.test.js`), and every screen measured in a browser on 2027-01-01 (`docs/testing.md`); on the devices still to check.
- [ ] Touch targets work on iPad and iPhone.
- [x] Keyboard focus is visible.
- [x] Status is not conveyed by color alone. 2026-12-24: every main screen rendered without colour. Fixed: a room that needs attention shows a "!", each kind of line on the network map has its own pattern, and the legend draws those same lines (`tests/unit/no-colour-only.test.js`).
- [x] English and Dutch labels are complete. `tests/unit/i18n.test.js` and the missing-translation sweeps.
- [x] Phone layout remains useful with artwork hidden. Tested at 390 px in a browser.

### Compatibility and performance

- [ ] Tablet tested on-device where possible.
- [ ] Phone tested on-device.
- [x] Desktop tested.
- [x] Core functionality does not depend on unsupported browser APIs. `eslint-plugin-compat` against the supported browsers.
- [x] No avoidable heavy animation or excessive resource usage. Only the energy flow, off with reduced motion.
- [x] Long-running WebSocket behavior stable from Phase 2 onward. (In production, 2026-12-25 to 26: the backend held one connection to Home Assistant for more than 27 hours, without a restart or a reconnect. Its memory rose, but stayed under half of its limit. A paired browser had the dashboard open for 26 hours without a reload and was still connected; the page's memory did not grow. On the tablet itself, 2026-12-28 to 29: still live and as fast after 24 hours, `docs/device-testing.md`.)

## 9. Suggested repository structure

Adjust after stack selection. Keep private runtime configuration outside the public repository.

```text
/
├── PROJECT_PLAN.md
├── README.md
├── LICENSE
├── .gitignore
├── .github/
│   └── workflows/
├── docs/
│   ├── architecture.md
│   ├── design-system.md
│   ├── testing.md
│   ├── deployment.md
│   └── security-and-privacy.md
├── app/
│   ├── frontend/
│   └── backend/
├── fixtures/
│   └── synthetic/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── deploy/
│   ├── docker/
│   └── kubernetes/
└── scripts/
```

Never commit real floor plans, real entity exports, raw `ha-mcp` output, private configuration, credentials or household-specific screenshots.

## 10. Claude Code working instructions

1. Read this plan and approved architecture diagram before proposing implementation.
2. Inspect repository and design assets without copying sensitive information.
3. Report missing inputs and ambiguities; do not guess architecture or home layout.
4. Work only on the currently approved phase.
5. Before editing files, state intended changes and privacy/security implications.
6. Keep changes small and reviewable; run relevant tests after each meaningful change.
7. Never use credentials in commands that may be logged or captured. Never print environment variables.
8. Never commit raw HA inventory or household-specific data.
9. Update the progress tracker and this plan after meaningful completed work.
10. At each phase gate, stop and present a review package. Wait for explicit approval.

### Required phase-gate report

For each phase report: deliverables completed; acceptance criteria passed/failed/not tested; tests and results; iPad/iPhone results where applicable; privacy/security review; known issues/deferred work; changed file paths only; exact next action requiring approval.

## 11. Progress tracking

Mark a task complete only when acceptance evidence exists. Do not mark work complete merely because code was generated. Record dates and evidence without private data, entity IDs, addresses, credentials or household details.

### Status vocabulary

Phases and areas use one set of words. Built is not verified, and verified is not approved.

| Status | Meaning |
|---|---|
| Not started | No work yet |
| In progress | Work under way, not yet usable |
| Built, awaiting verification | Merged, but evidence on the target (real Home Assistant, real device) is missing |
| Verified | Automated tests pass and it was observed working where it is meant to run |
| Approved | The owner accepted it, recorded in the approval log |
| Blocked | Cannot continue without an input or approval, named in the notes |

Milestones are tracked in four separate columns, so implemented, tested and independently verified never blur:

| Column | Meaning |
|---|---|
| Implemented | Merged on `main` |
| Tested | Automated tests pass, against fakes (identity provider, Home Assistant), never the real ones |
| Verified in the preview | Seen working in the cluster preview against the real Home Assistant, checked by someone other than the code's author or with recorded evidence. "Reported" means claimed earlier and not re-checked |
| Verified on a device | Checked on the real tablet or phone, following `docs/device-testing.md` |

This tracker is the only place that holds milestone status; other documents link here.

### Current project status

Reconciled 2026-11-23 against the code, the merged pull requests and a read-only look at the cluster.

| Area | Status | Notes |
|---|---|---|
| Phase 0: Preparation | Approved | Stack, repository and privacy baseline in place 2026-11-15 |
| Phase 1: Design/mockup | Approved | The owner moved on to Phase 2 on 2026-11-15. One acceptance item stays open: touch on a real device. The owner approved the fidelity to the references on 2026-12-26 |
| Phase 2: Local application | In progress | Approved 2026-11-17. Of 11 milestones (steps 1 to 10 and 6b), all are implemented, and step 10 (commands) is on in production since 2026-12-24; on the tablet only the live view over 24 hours is verified, on the phone nothing |
| Phase 3: Cluster deployment | In production | The preview ran in the cluster from 2026-11-18; production since 2026-12-21 (owner's go), now release v0.44.0, commands on. Open: the device tests (7.6) |
| Privacy baseline | Verified | `scripts/privacy-check.mjs` in every verify; history, CI logs and every published image checked 2026-11-23, images v0.2.0 to v0.6.0 on 2026-11-29 (`docs/security-and-privacy.md`); the live states scanned on the real instance on 2026-11-25 and 2026-11-29. Every published image tag secret-scanned again on 2026-12-20 (security review) |
| Target-device testing | Started | The 24 hours on the tablet, v0.29.0 (2026-12-28 to 29, reported by the owner). The rest of the checklist in `docs/device-testing.md` has not been run on any device |

### Phase 2 milestone tracker

Production runs release v0.44.0 (2027-01-01). Work merged after that is not in production yet.

| Milestone | Implemented | Tested | Verified in the cluster (preview, then production) | Verified on a device |
|---|---|---|---|---|
| 1. Backend skeleton | Yes | Yes | Yes: health and sign-in redirect answer (2026-11-23) | n/a |
| 2. OIDC sign-in | Yes | Yes | Yes: the redirect carries PKCE, state and nonce and returns to its own address only, the cookie is `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax` (2026-12-25); a full sign-in is reported by the owner | **Not tested:** Safari 15 cookie persistence after closing Safari and after a restart |
| 3. Pairing | Yes | Yes, including that removing a device ends its live stream | Yes: a computer paired as a tablet works in production and keeps only its setup state and when it last reached the backend (2026-12-25). After it was removed there, the same browser is refused by every API route, is led to the sign-in page and keeps nothing (2026-12-31). Removed while its page was open, that page stood at the sign-in page within 5 seconds and had wiped what it kept (2027-01-01) | **Not tested:** pairing on the tablet after a Safari restart and after 7 days in use, and the wipe after 3 days switched off |
| 4. Home Assistant, read-only | Yes | Yes | Yes: connected to the real instance, one reconnect seen in the log | n/a |
| 5. Configuration in the backend | Yes | Yes, including the sync between devices | Reported: browser checks against the real backend | Not tested |
| 6. Live states, backend | Yes | Yes, including the allowlist filter (every domain since 2026-11-29) and the address and location drops | Yes: every state it served was scanned on 2026-11-25 (v0.2.0) and with the allowlist on 2026-11-29 (v0.5.0): no address, coordinate, account or tracker id, geocoded address, Wi-Fi name or picture address | n/a |
| 6b. Live states, frontend | Yes | Yes | Yes: every screen with live data in production (2026-12-25) | Partly: still live and as fast after 24 hours on the tablet (2026-12-29, reported); not checked per screen, nor on the phone |
| Theme from the sun state | Yes | Yes | Yes, in production: dark after sunset (2026-12-25), light after sunrise in a page that stayed open (2026-12-26) | Not tested |
| Registry changes at once | Yes | Yes | Partly: the real instance accepts the subscriptions (no refusal in the log, 2026-11-24) | n/a |
| 7. Energy and climate, read-only, with gas and water | Yes | Yes | Yes: with live data in production (2026-12-25) | Not tested |
| 8. Network sources, read-only | Yes | Yes, including the privacy of the map | Partly: the map builder run against the real instance (2026-11-25), no address in its output; in v0.3.0, the screen was not inspected | Not tested |
| 9. Music, read-only | Yes | Yes | Yes: with real speakers in production (2026-12-25) | Not tested |
| 10. Commands | Built with commands off (B1 to B5, 2026-12-20): the command module, the lock and household PIN, and the live controls sending to it; on in production since 2026-12-24 | Yes, against a fake Home Assistant, including a browser check of a lamp, the confirmed all lights off and its cancel | Yes, in production: lamps, heating, air conditioning, a speaker group and single speakers (2026-12-24 and 25) | No |
| Entity options and person pictures (2026-11-26) | Yes | Yes | Partly: pictures fetched from the real instance; the rooms looked at in production (2026-12-25) | Not tested |
| Review follow-ups: allowlist filter, picture revalidation, people setting (2026-11-29) | Yes | Yes | Yes: all a paired tablet receives scanned in production (2026-12-25): no address, coordinate, account id, picture address or token | Not tested |
| 2.14 Styled pages | Yes | Yes | Reported | Not tested |
| 2.15 Pull to close | Yes | Yes | n/a | Not tested |
| Security review (7.4) | Review done 2026-12-20 (code and the running preview, no test pod); its fixes are merged (#101 to #110) and in v0.16.0; approved by the owner 2026-12-21. The outside review's fixes (#115) are in v0.17.0 | | | |

On 2026-12-25 every screen was opened in production with live data (tablet and phone sizes, English and Dutch, Light and Dark). The Network tab waits for the household PIN on a tablet and was checked only up to that question.

Explicitly outstanding until tested on the hardware: **Safari 15 cookie persistence on the tablet**, and **all phone acceptance** (`docs/device-testing.md`). Neither may be marked done from an emulator or a desktop browser.

### Approval log

| Gate | Approval required to start | Approval recorded |
|---|---|---|
| Phase 1 | Start static design/mockup | Yes, 2026-11-15 (request to build the dashboard following this plan; read as Phase 0 and 1 only) |
| Phase 2 | Start live HA integration/local app | Yes, 2026-11-15 ("proceed with phase 2"); go on the reviewed architecture 2026-11-17 ("Go for phase 2") |
| Early preview | Demo in the cluster for device testing (section 7.0) | Yes, 2026-11-15 ("deploy the early preview version") |
| Live read-only preview | Connect the preview to the live Home Assistant with a token | Yes, 2026-11-18 (go for step 4, "including connecting to the live instance") |
| Review follow-up | Work items 1 to 11 of the 2026-11-23 review: publish the fixes to the preview, a LAN and VPN allow-list on its route, theme from the sun state, faster registry updates, sync tests, steps 7 to 9, a dashboard token of its own, the device checklists | Yes, 2026-11-23 ("I approve all up to 11") |
| Namespace | A8: the dashboard in its own namespace | Yes, 2026-11-23 |
| Step 9: live music | Music read-only from Home Assistant (section 6.8) | Yes, 2026-11-27, read-only, separate from the Phase 2 approval; the design is presented before building |
| Device commands | Step 10: any service call to Home Assistant | Development and design: yes, 2026-12-17 ("You have a go to proceed to the next phase, the commands"; design agreed after review the same day). Turning commands on: yes, 2026-12-24, every type step 10 has a command for, see the step 10 status below |
| Dashboard credential (A3) | Replace the shared token with the dashboard's own | Approved 2026-11-23; deployed 2026-11-27 |
| Phase 3 | Cluster/container/Helm work beyond the preview | Yes, 2026-12-21, with the production rollout |
| Security review | Section 7.4, before production; a test pod for NetworkPolicy needs its own go; the owner accepts its findings | Started 2026-12-20 ("Yes please do it"), without the test pod; approved by the owner 2026-12-21 |
| Preview releases | Merge and release to the preview without a go per release | Yes, standing, 2026-11-29 |
| Production rollout | Deploy approved cluster changes, after the security review | Yes, 2026-12-21, commands off |
| Production releases | Merge, tag, publish the stable image and pin it in the chart without a go per release | Yes, standing, 2026-12-24 ("Standing permission to do this") |

### Step 10 status

| Part | Status |
|---|---|
| Development phase | Approved 2026-12-17 |
| Design | Approved 2026-12-17, after the owner's review |
| Implementation | Approved with the design; tests first; built with commands off |
| Commands turned on | Approved 2026-12-24, without waiting for the device tests: first one indoor lamp and one speaker ("it has permission to start with the commands", "Yes" to turning them on in production), the same evening every light ("For the lights you have a go for all") and then every type ("go for all types as long as it doesn't disturb us"). Every type means what step 10 has a command for: lights, music, climate, and each switch or scene the household enables in the room settings. Watering stays off; locks, alarm panels and covers have no command |
| Production | Commands off from 2026-12-21, on since 2026-12-24 (`COMMANDS_ENTITIES` is `*`) |

### Approval boundaries

| Activity | Approval |
|---|---|
| Phase 2 read-only integration | Approved |
| Step 9, music read-only | Approved (2026-11-27) |
| Step 10, device commands | See the step 10 status above |
| Releases (merge, version, tag, image, image pin in the dashboard's chart) | Standing permission: preview since 2026-11-29, production since 2026-12-24, within that scope |
| Security review test pod | Separate approval required |
| Other cluster or infrastructure changes | Separate approval required |
| Full Phase 3 and production | Approved 2026-12-21, commands off; commands on since 2026-12-24 |


- Phase 0 and Phase 1: approved and closed.
- Phase 2: approved and built. Commands (step 10) turned on by the owner 2026-12-24; the tests on the tablet and phone are open.
- Phase 3: approved, in production since 2026-12-21.
- Standing permission: merging pull requests in this repository and releasing them (version, tag, image, and the image pin in the dashboard's chart), each after the local checks and CI pass. To the preview since 2026-11-29, to production since 2026-12-24.
- Each of these still needs the owner's explicit go, even inside an approved phase: a new kind of command, other cluster or chart changes, giving the cluster a new Home Assistant credential, and building a design that is waiting for approval.
- Merging a pull request in this repository changes neither the image nor the cluster.

### External review

The plan is reviewed by an external reviewer (ChatGPT) at the owner's request. A review is input, not approval: only the owner approves, in the approval log.

| Review | State | Outcome |
|---|---|---|
| 2026-11-17 | Done | Answered in `docs/phase-2-architecture.md` ("Where this differs from the review of 2026-11-17") |
| 2026-11-23 | Done | Status tables reconciled; environments and network decision written down; credential audit; two fixes (#35); security review added as a gate (7.4) |
| 2026-11-23, second round | Done | Personal and infrastructure references removed from the docs; every published image scanned; demo isolation proven and tested; one namespace wording (A8) everywhere; one milestone tracker with implemented, tested and verified kept apart; dedicated credential decision (A3) recorded |
| 2026-11-26, third round | Done | Sections 6.1 to 6.9 point to the milestone tracker; approval gates for step 9 and the credential; credential provisioning and its checks (`docs/deployment.md`); privacy of people and pictures (`docs/security-and-privacy.md`); device and theme checks (`docs/device-testing.md`); backend authorization tests required in step 10; Phase 3 network requirements in 7.3. Code follow-ups listed in section 12, each needing approval |
| Next | Open | |

For the next review, read in this order: this section and section 11 (status, approvals); `docs/phase-2-architecture.md` (environments, network); `docs/security-and-privacy.md` (audit); `docs/testing.md` (acceptance, mocked versus real versus device); section 7.4 (security review). Label findings Verified, Reported but not independently verified, Not yet tested, or Documentation inconsistency. Before the next review, every table above says what is true on that date.

### Progress log

Each progress update describes the state on its own date and is not corrected afterwards. The current state is in the tables above.

### Progress update template

Append an entry whenever meaningful work is completed:

```text
## Progress update: YYYY-MM-DD
- Phase:
- Status:
- Completed:
- Tests/evidence:
- Privacy/security review:
- Blockers:
- Approval needed:
```

## Progress update: 2026-11-15

- Phase: 0 and 1.
- Status: Phase 1 ready for review.
- Completed: the four mocked screens in English and Dutch with three theme modes; requirements 2.7 to 2.10 as working mocks (heating target control, floors and rooms editor, card layout editing, rooms linked to areas with entity inclusion and exclusion, optional EV charging, network views All, UniFi and Zigbee, export and import of the configuration); tooling, tests, CI and documentation.
- Tests/evidence: `scripts/verify.sh` passes (ESLint, Stylelint, 46 unit tests, privacy check). Browser checks at desktop, tablet landscape and portrait, and phone size in both themes and languages; details in `docs/testing.md`.
- Privacy/security review: passed. Synthetic labels and ids only, no addresses, no credentials, no network calls (`connect-src 'none'`). The reference screenshots and the supplied architecture image are not in the repository.
- Blockers: none for Phase 1. Not tested on a real tablet or phone.
- Approval needed: review of Phase 1, then explicit approval before any Phase 2 work (live Home Assistant, `ha-mcp` discovery).

## Progress update: 2026-11-17

- Phase: 1 extensions and the early preview (7.0, stage 1).
- Status: preview live on the tablet; Phase 2 still waits for the owner's go.
- Completed: settings with child lock, version and commit, diagnostics (2.11, 5.8); multi-speaker music card with tabs or a list, groups, temporary groups and stop casting (2.12, 5.9); first-run setup whose choices are all in the settings (2.13, 5.10); credits for the design inspiration in the README; preview image published by a manual workflow for amd64 and arm64; Helm chart in the owner's repository; the identity provider now sends Safari 15 and older to its simplified login page, so the iPad can log in.
- Tests/evidence: `scripts/verify.sh` passes (lint, 84 unit tests, privacy check); browser checks per feature; the chart's test boots the pinned image as the pod runs it; the login redirect is tested in the cluster's ingress controller version and confirmed live; the owner logged in on the iPad.
- Privacy/security review: passed for every change. Images hold demo data only, no token anywhere.
- Blockers: none.
- Approval needed: go for Phase 2. Decisions for it: how speaker group members are learned (2.12), sign-in mode and pairing (2.13), whether the backend lives in the Home Assistant namespace or its own (7.0).
- Later that day: go given. Decided: Node backend, OIDC sign-in, 30-day device sessions. Step 1 done: the image now runs a Node backend (demo only, no Home Assistant code) instead of nginx.

## Progress update: 2026-11-18

- Approval: the owner gave the go for step 4, the read-only Home Assistant connection, including connecting to the live instance.
- Completed: steps 2 and 3 (OIDC sign-in, pairing) are live; every page uses the site's style (2.14); step 4 built: live mode with a read-only WebSocket client, tested against a fake Home Assistant.
- Verified: a non-admin user may list floors, areas, devices and entities (Home Assistant 2026.11.1 source, no admin check on those commands).
- Live: the preview runs in live mode and is connected to Home Assistant (2026.11.1), read-only. Token: the non-admin token another application already uses, resealed for the dashboard (owner's choice, temporary; see decision A3).
- Decided: no "Connect" button in step 5. It is parked as an optional feature for installs without GitOps, with its trade-offs in `docs/phase-2-architecture.md`. Step 5 is the backend configuration store.
- A paired tablet has no edit buttons for the household layout; it is changed on a phone (owner's choice).
- Step 6, backend half: live states from Home Assistant, cleaned of credentials and context, served to signed-in sessions as a snapshot and a stream.
- Step 6b (2026-11-22): the frontend shows the live states. Areas are rooms, Home Assistant floors are floors; controls are read-only until step 10; parts that are not live yet say they show demo data. Checked in a browser against the fake Home Assistant: a state change reaches the screen within a second and a control is refused as read-only.
- Step 5 built: the household's configuration is kept by the backend and shared by all devices (details in `docs/phase-2-architecture.md`). Checked in a browser against the real backend: a browser's configuration moves to the backend once, a fresh tablet shows it and skips the setup, a stale save is refused.

## Progress update: 2026-11-23

- Phase: 2 (review, no build work).
- Status: documentation reconciled with the code and the cluster after an external review.
- Completed: one status vocabulary; phase, milestone and approval tables brought in line; environment matrix and network architecture written down (`docs/phase-2-architecture.md`); credential and privacy audit of the code, the full git history, all CI logs and the deployed image (`docs/security-and-privacy.md`); read-only and device acceptance lists split into mocked, real-instance and real-device evidence (`docs/testing.md`).
- Found: a media player attribute that carries a Home Assistant access token passes the backend's filter (none present in the live states at the time of the check); an open live stream is not closed when its device is revoked or its session ends; the registry is refreshed every 15 minutes only; Automatic theme still uses the mock sun state in live mode; several documents still described the preview as a demo without a token.
- Privacy/security review: no secret or household data found in the repository, its history, CI logs or the image.
- Blockers: the namespace decision needs the owner's confirmation; the device checklists need the devices.
- Approval needed: see section 11, approval boundaries, and the review summary.
- Later that day (items 4 to 6): Automatic theme follows Home Assistant's sun entity in live mode; registry changes reach the browser at once; the configuration sync has its own tests. Checked against the fake Home Assistant and in a browser; not on the devices.


## Progress update: 2026-11-23, second review round

- Phase: 2 (documentation and one test; nothing deployed).
- Completed: references to a private application, the private chart repository, the storage type, the ingress controller and the identity provider product removed from the docs (the product stays only as a setup example); the full security review report stays outside the repository (7.4); demo and preview defined once; namespace wording follows A8 everywhere; the milestone tracker now separates implemented, tested, verified in the preview and verified on a device; decision A3 records one dedicated token per application.
- Tests/evidence: a new test runs the backend as the image does and proves a demo with Home Assistant settings exits before connecting, even to a reachable Home Assistant with a valid token (fails when the refusal is removed); every published image version scanned with a planted control.
- Privacy/security review: no credential found anywhere, so none needs rotating.
- Blockers: the dashboard's own token (item 10) and the device checklists (item 11) need the owner.

## Progress update: 2026-11-25

- Phase: 2. Releases v0.2.0 and v0.3.0, both deployed to the preview.
- Completed: step 7 (energy, gas, water, climate; hardened against unavailable and odd states). A privacy fix: the live states sent network identifiers (MAC and IP addresses, host names, Wi-Fi names) and locations (coordinates of people, phones and zones, a phone's geocoded address, calendar event locations) to signed-in browsers; all filtered now, and people, trackers and zones send their name only. People are shown by zone (home, away, the zone's name). Step 8 (network map from UniFi and ZHA, built in the backend with opaque ids) with the Speedtest.net result on the WAN card when that integration exists.
- Tests/evidence: every state the preview served scanned for addresses and locations (none found); the network map builder and the speedtest reader run against the real instance (no address in the output).
- Privacy/security review: the filter fix above; no credential found.
- Decision: the speedtest comes from Home Assistant, not the browser (an iPad measures its own Wi-Fi, not the connection); the UniFi console's own speedtest is not exposed by Home Assistant's UniFi integration and would need a separate credential, so it is not used.

## Progress update: 2026-11-26

- Phase: 2. Release v0.4.0, deployed to the preview.
- Completed: per entity in a room's settings, read-only (shown, never switched from the dashboard; unlocking needs a second tap) and ignore when unavailable (greyed, no warning). Person pictures served by the backend from Home Assistant, without the picture's address reaching the browser.
- Found: Home Assistant itself was OOM-killed repeatedly overnight. Cause: each Speedtest.net run adds about 215 MiB to Home Assistant (measured in a throwaway pod). Fixed outside this repository: a higher memory limit and request, polling off, one test a day. Documented in `docs/deployment.md` for anyone enabling that integration.
- Tests/evidence: picture path, type and size checks; locked tiles have no control; ignored entities are not counted; both real pictures fetched by the deployed code.
- Privacy/security review: the picture proxy accepts only Home Assistant's picture paths and always fetches from Home Assistant's own address. Read-only is a dashboard setting today; step 10 must enforce it in the backend.
- Blockers: the dashboard's own token (item 10), the device checklists, and approvals for steps 9 and 10.

## Progress update: 2026-11-27, third review round

- Phase: 2 (documentation only; nothing built, published or deployed).
- Completed: sections 6.1 to 6.9 reconciled with the milestone tracker, which stays the only source of status; approval log rows for step 9 and the dashboard credential; credential provisioning with checks that the old token is unused and that revoking the new one affects nothing else; privacy of people and pictures written down; device and theme checks added; step 10 requires backend authorization tests for read-only; default-deny and no browser-to-Home-Assistant traffic kept in 7.3.
- Found: a browser may keep a loaded picture for up to 10 minutes, so a removed device can still show one it already had; the live-state filter is an allowlist only for people, trackers and zones. Both are follow-ups needing approval.
- Already in place: the speedtest is optional and read-only for the dashboard (it reads sensors, never calls a service, and hides the speedtest without data); no device command exists.
- Later that day: the dashboard's own token deployed and checked (section 12); step 9 approved, step 10 not; the three follow-ups approved.
- Blockers: the device checklists and the step 10 approval. The revocation check was made optional (owner, 2026-11-27).

## Progress update: 2026-11-29

- Phase: 2. The three follow-ups of the third review round, built; not released.
- Completed: the live-state filter is an allowlist for every domain; picture responses are revalidated on every use (`no-cache` with an ETag), so a removed device stops showing a picture at once; the household chooses which people the home screen shows.
- Tests/evidence: an unknown attribute is dropped in every domain; a test fails when the frontend reads an attribute that is not allowed; ETag, 304 and a removed device's 401 even when revalidating; people settings, export round trip and every layout and language. The new filter run on the real instance: 1097 states, no address, no picture address.
- Blockers: the device checklists and the step 10 approval.

## Progress update: 2026-11-29, step 9

- Phase: 2. Step 9, music read-only, built after the owner approved the design.
- Completed: permanent Cast groups recognised (the backend flags them by their device model in the registry); speakers and groups managed by default, TVs, boxes, account players and restored players not; group members only from the household's configuration; controls by each player's capabilities, read-only until step 10; the music screen says plainly that Cast speakers cannot be grouped from Home Assistant.
- Tests/evidence: defaults, group kind, members, capabilities, a member shown once under its playing group, odd and unavailable states in every layout and language, every music control classified as a command, no service call in the backend's command list. On the real instance: 13 players, 5 managed by default.
- Blockers: the device checklists and the step 10 approval.

## Progress update: 2026-12-01

- Phase: 2. Follow-up of the security review answers; nothing outside the standing preview-release permission.
- Completed: the system OpenSSL removed from the runtime image with the only two programs that used it (Alpine's package manager and busybox's TLS helper); the release scan has no high finding left in image packages. Residual findings documented with identifiers and exposure, including Node's bundled OpenSSL, which scanners do not see; their acceptance needs the owner. Tests for the 20-stream limit (boundary, concurrent opens, slots freed) and read-command timeouts (cleanup, reset, recovery). A log check added to the privacy regression tests. The control status table has one column per label. A per-check results record for the devices. A network isolation test plan, kept private, waits for the owner's approval.
- Blockers: the test pod (owner approval), the device checklists, acceptance of the residual image findings.

## Progress update: 2026-12-03

- Phase: 2, security review (7.4), network part, with the owner's approval.
- Completed: the in-cluster network test with two throwaway pods (removed afterwards, the dashboard untouched): the dashboard's egress is limited to DNS, the identity provider and Home Assistant's API, and an unrelated workload reaches neither the dashboard nor Home Assistant's API. Pod Security `restricted` is enforced in the dashboard namespace. The owner accepted the residual image findings as monitored risk. Report and details kept private.
- Later that day: the checks from outside the LAN, from the owner's phone: the dashboard and Home Assistant are refused without VPN and open with it; no route through the in-cluster public tunnel serves either host. The network isolation test is complete.
- EV charging from live statistics parked until the owner has a charger in Home Assistant.

## Progress update: 2026-12-04

- Phase: 2. Protection for a lost or stolen tablet, as approved by the owner.
- Completed: device sessions end after 3 days without use (a tablet in use renews it, so no re-pairing); a paired device keeps no household data at rest; it wipes what it keeps once it has not reached its backend for 3 days or its session is gone; a person can remove all devices at once. Find My's "Erase iPad" stays the only way to remove the session cookie from Safari itself.
- Limit: the page only loads on the LAN or VPN, so the self-wipe runs when the tablet reaches home again; what stays on a stolen tablet in the meantime is only its language, theme, child lock and setup state.

## Progress update: 2026-12-06

- Phase: 2. Calendars, as asked for by the owner.
- Completed: a Week card (Monday to Sunday, arrows) from the calendars chosen under Settings, Calendars, each in its own configurable colour, read through Home Assistant's CalDAV integration. Items whose title starts with 🔒 show as Private; their title never leaves the backend. Only title and times are sent.
- Next: set up CalDAV in Home Assistant for the shared calendar and check the card against it.

## Progress update: 2026-12-17

- Phase: 2. Fixes released to the preview (v0.12.1 to v0.12.3): the Week card asks for a calendar instead of hiding; settings changes stick again (undone after every save since v0.7.0); no crash on quick saves; live updates wait while the screen is touched or scrolling; calendar changes show within 5 minutes with at most one iCloud query per calendar every 4 minutes. Owner confirmed the settings and calendar fixes on the phone.
- Approved: step 10, commands. Design written (`docs/phase-2-architecture.md`, step 10): a fixed service list, the child lock and per-tablet rights kept by the backend, hold for everyday and the PIN for risky commands, confirmation, rate limits, a log without names.
- Later that day: the design revised after the owner's review (risk per command, fail-closed lock, PIN rules, confirmation, limits, outcome, off switches, tests first, the gate before turning commands on) and approved. Watering is built but untested: there is no watering device in Home Assistant yet.
- Next: the authorization tests, then the command module, with commands off.

## Progress update: 2026-12-20

- Phase: 2. The owner's feedback of 2026-12-17 and 2026-12-18 first, then step 10.
- Owner decisions (2026-12-18): person sessions renewed by use, ending after 7 days without use and 30 days after sign-in, kept across restarts; everyday commands work for any signed-in person with a valid session, only the settings actions in the step 10 design need a sign-in within the last 10 minutes.
- Completed: sliding person sessions kept hashed in `DATA_DIR/sessions.json` (`SESSION_IDLE_DAYS`, `SESSION_MAX_DAYS`; `SESSION_HOURS` refused). Also fixed: the live stream's session check used up the hourly renewal without sending the renewed cookie, so a paired tablet could lose its cookie about 3 days after pairing. How the 15-minute identity check can work with long sessions is in the step 10 design.
- Completed: typing and open dropdowns are no longer undone by updates (the owner's videos): data arriving in the background (live states, calendar, connection status, device list, another device's configuration) waits while a field or select has the focus, for at most 5 minutes without typing. The calendar and status loaders rendered at once every minute, past the existing wait. Checked in a browser at phone, tablet and desktop size against a fake Home Assistant changing every 300 ms.
- Completed: background updates change only what changed (redraw fix, step 2). The new markup is compared with the page node by node (`morph.js`); unchanged nodes stay, so an open sheet, a scrolled list, a picture and a pressed button are no longer rebuilt, and the field with the focus is never touched. A generic patch was chosen over hand-marked regions: every view benefits and no markup has to be kept in step. A tap still draws afresh. Checked in a browser: a light changing every 700 ms changed 0 to 1 of about 270 nodes per update at phone, tablet and desktop size.
- Completed: buttons that switched back (the owner's video of the theme menu). Every live update re-derived the screen from the address and with it closed an open menu and disarmed a pending second tap; a tap on Dark then landed on a menu that had just closed. Live updates and another device's configuration now keep both. Also fixed: a configuration check that left the backend before this browser's own save, and answered after it, brought the old configuration back; and a background render now also waits while a mouse button is down and until the click after a release has landed. Walked all 34 Settings controls against a fake Home Assistant: none switches back.
- Completed: stale motion (hallway motion at 19:41 still shown at 19:44). The recorder history shows why: the sensor reports motion for about a minute per detection, and an occupancy entity of the same device stays on for 10 minutes after the last one. Occupancy and presence counted as motion, and a room used only its first sensor. Motion sensors now decide; occupancy and presence count only in a room without one. "Motion recently" also ends 10 minutes after the movement without waiting for another event, and the clock moves on in a quiet house (a refresh every minute); the legend said 15 minutes.
- Completed: no doors where there are none. Every live room had the door icon, so each room on the plan looked like a door sensor; a room's icon now comes from its area name (English and Dutch words), a house otherwise. A house without door sensors shows no door chip, no door phrase ("All quiet." when nothing else is going on) and no door entry in the legend.
- Completed: a room groups a device's entities under the device's name (the owner's photo: three indicators and a matrix of one clock, without saying so). The backend now also sends each entity's device and the names of those devices (the user's name first); tiles show Home Assistant's own full name, and under a device heading the name without the device in front. A device with one entity in a section gets no heading. Checked against Home Assistant 2026.11.1's registry source: the entity list has `device_id` but no `has_entity_name`, so names are taken from `friendly_name`.
- Completed: the step 10 design now has two unlock levels (owner, 2026-12-18): unlock by hold or the unlock PIN for guests (everyday commands, no private data), and the household PIN for elevated commands and private data (calendar events, who is home with pictures, everything on the Network tab), enforced by the backend in every response and in the stream. The PINs may never be equal and failures count across both; the household window falls back to unlocked after 5 minutes without use. Signed-in persons never need a PIN; tablet rights, PINs and turning commands back on need a sign-in within 10 minutes.
- Released v0.13.0 to the preview (part A).
- Completed: step 10 tests first (B1). `app/backend/commands.js` holds the contract and a stub that refuses everything; `tests/backend/commands.test.js` has 50 refusal cases from the design (sessions, both PINs, the household window, rights, validation, entity checks, confirmation, limits, Home Assistant down), each proving no service call is made, plus their reasons and the permitted cases as todos until the module is built; the private-data routes are a todo in the authorization matrix. Every todo fails against the stub, so none passes by accident.
- Completed: step 10 B2, the backend lock (`commands.js`). Per tablet on disk: rights (lights and music after pairing), unlock by hold or PIN, idle time, both PINs as scrypt with a per-tablet salt, wrong tries across both PINs (wait after 5, off after 20). Windows in memory only: unlock, and the household window (5 minutes, falls back to unlocked); they end on locking (on the tablet or by a person), a rights, PIN or lock change, "stop all commands" and a restart. Routes: `POST /api/command` (authorizes, then 501 until B3; 503 while `COMMANDS_ENABLED` is not `true`), `POST /api/lock`, `GET /api/tablet`, `PUT /api/tablet/rights`, `/pin` and `/lock`, `POST /api/commands/stop` and `/resume`; person changes need a sign-in within 10 minutes. Private data is enforced by the backend: a tablet without the household window gets 403 on calendars, calendar events, the network and pictures, no people, trackers, zones, network-map or phone states, and a registry without them; the stream sends every state again when its window opens or closes.
- Completed: step 10 B2b, the identity check. With `OIDC_ACCESS_GROUP` set the backend asks for `offline_access`, keeps the refresh token sealed (AES-256-GCM, key derived from the client secret) and every 15 minutes refreshes it and reads `groups` from userinfo: removed from the group, deactivated or revoked means signed out; a provider that is down ends nothing. Without a refresh token, sign-in is refused rather than left unchecked. "Sign out everywhere" ends all of a person's sessions. Checked in the authentik 2026.11.0 source: a refresh token only for the `offline_access` scope, and only when the provider lists the `refresh_token` grant. The authentik provider and the chart's group setting follow in helm-charts.
- Completed: step 10 B3, the command module (`commands.js`, still off). A fixed table (lights, music, climate everyday; switches, scenes, all lights off and watering elevated; scenes, all lights off and watering confirmed; watering off until a device exists), strict schemas with the entity's own ranges, lists and capabilities, a check against the registry, the state and the household's configuration right before the call (hidden, diagnostic, unavailable, restored, read-only, enabled for commands: a new per-entity option), confirmation ids bound to the session or tablet, the entity, the command and its exact parameters (30 seconds, once, dropped on locking, rights changes and "stop all commands"), limits refused rather than queued, and the outcome: done only with a state change carrying the call's context, else unknown or failed. `call_service` exists once: Home Assistant's connection hands its sender out a single time, to the command module; read commands never include it. One log line per command or refusal, without ids, names or values.
- Completed: step 10 B4, the frontend. On a paired tablet, calendar events, who is home and the network wait behind a "Household PIN" card until its household window is open, and are dropped again when it closes; the tablet no longer asks for them meanwhile. A 6-digit pad sends the household or unlock PIN to the backend (`POST /api/lock`), hold to unlock unlocks there too, touches report use once a minute. Under Settings, Devices, a person opens each tablet's lock and rights: what it may control, hold or unlock PIN, idle time, both PINs (set, change, remove; never shown), lock now; all disabled without a sign-in in the last 10 minutes, with a link to sign in again. Also there: commands off, on or stopped, stop and turn back on, and sign out everywhere. Room settings offer "enabled for commands" for switches, two taps to enable. Tile taps still go to Home Assistant's own state only; wiring them to `POST /api/command` comes with turning commands on.
- Released v0.14.0 to the preview (part B, commands off).
- Completed: cameras (owner, 2026-12-20). A room shows each camera's snapshot, fetched by the backend from Home Assistant's camera proxy (`/api/ha/camera/<id>`, at most one fetch per camera every 4 seconds, refreshed every 5 seconds on screen) and "camera off" without one; the camera's own URL and access token never reach the browser. Cameras, alarm panels, locks and lock sensors are private like people and the network: a tablet sees them only with its household window, unless a person turns on "visible to guests" for that camera in room settings (two taps). The house has no alarm panel or lock yet, so those are private by rule but not shown. The paired-devices list was already for people only.
- Released v0.15.0 to the preview (cameras).
- Completed: step 10 B5, live controls send commands (still off).
- Completed: the security review (7.4) of the code and the running preview; its fixes in #101 to #110, the report kept outside the repository with the owner.
- Released v0.16.0 to the preview (B5 and the review's fixes).
- Next: the owner approves the review's report; then the device tests; then turning commands on, only after the owner's approval.

## Progress update: 2026-12-21

- Phase: 3. Production rollout (owner's go), commands off.
- Completed: the owner approved the security review and accepted its remaining low and info items.
- Completed: the 7.5 checks (evidence there). The data moved to network storage so the pod is no longer tied to one worker; a one-time copy kept every tablet paired.
- Open: the device tests (7.6); commands, only after their own approval.
- Later that day: 7.3 and the Phase 3 acceptance criteria checked against the live deployment; a test now covers the diagnostics and the exported configuration (7.4). Phase 3 is accepted except what needs commands or the devices.
- Released v0.17.0 to production: the outside review's fixes (#115) and docs without device models (#116).
- Released v0.18.1 (2026-12-22), the owner's remarks from the tablet: the child lock lines up with the top bar, a sheet's close button stays in view while it scrolls, a person's Settings shows each tablet's settings (where the household PIN is set; they never loaded), the tablet says where its household PIN is set, paired devices can be renamed and show the time they were last used, a tablet setting moves on the tap and "Saved" follows it (it came first), and the energy artwork shows today's totals when Home Assistant's Energy settings name no power sensor.
- v0.18.0 was tagged but never published: the image scan stopped it on a critical CVE in Node 26.13.1 (fixed in 26.15.1). v0.18.1 is the same code on the new base image, which also replaces the Node that v0.17.0 ran on.
- Design and layout review (2026-12-22, done): 30 findings, ranked. The plan, agreed with the owner: v0.18.2 fixes what the v0.18 fixes made worse (F1 to F3), v0.19.0 the other high ones (F4 to F10, the home layout with a mockup first), then the medium and low ones.
- Released v0.18.2 (2026-12-22): the child lock is the top bar's last item instead of floating (it overlapped the settings button in Dutch and covered content while scrolling); each sheet has a sticky bar of its own with the lock and close, so no control scrolls beside them (the sticky close button sat over 37 of 79 Settings controls); the "Demo data" chip no longer shows in live mode.
- Released v0.19.0 (2026-12-23), the two home layouts the owner chose from mockups (F4) and one theme choice (F9). A landscape tablet shows the lights and music cards beside a smaller floor plan, on the first screen instead of two screens down. A phone shows the title in the top bar, the facts as one line of text, only tappable chips, a compact room list and the week as rows; language and theme are in its settings. Light, Dark or Automatic replaces Manual, Automatic and Off everywhere; stored choices keep their meaning. Also fixed: top bar buttons ran off the screen between 900 and 1023 px, and the speaker icon sat on a line of its own.
- Released v0.20.0 (2026-12-23), the other high findings. Energy shows its status before the artwork (F5). Buttons say what a tap does ("Turn off AC") beside the state in words; string lights and loudness are switches (F6). One data state beside every screen's title: "Demo", "Live" or, when the connection is gone for 10 seconds, "Offline since" (F7; it said "Live" then too). While locked, controls that refuse a tap are dimmed with a small lock (F8). The setup's buttons stay at the bottom edge, in a fixed order, and the last step has no skip (F10). On a landscape tablet the people and chips wrap: a pill was cut off at the edge of a row that scrolled sideways.
- Released v0.21.0 (2026-12-24), the medium and low findings (F11 to F30); the design review is finished. Rooms: the target temperature is the big number, unreachable lamps count, and the wall switch that feeds them sits with the lights. Editing: the plan editor scrolls into view with its own Done button, the edit bar stays on screen, resetting the layout takes a second tap, cards are hidden, not removed. Network: the internet status on top, one filter menu, the tabs named Devices and Resilience. Settings: three tabs, and a PIN that is readable while typed and saved by its button. One card header everywhere, "Nobody home" when everyone is away, no bell without content, and speaker and floor tabs wrap instead of scrolling. Also fixed while measuring: map labels over node texts on a narrow map, and the PIN pad on a phone held sideways.
- Released v0.21.1 (2026-12-24): no state by colour alone (section 8), and no label over the network map's texts. Left before commands: the device tests (`docs/device-testing.md`, "A first session").
- Released v0.21.2 (2026-12-24): four small display fixes after a first look in Safari on a simulated tablet (`docs/testing.md`). It does not count as a device test.
- Released v0.22.0 (2026-12-24): a paired tablet that is safe to leave with guests. What belongs to a camera, alarm panel or lock (detections, recording and privacy switches) now waits for the household PIN too, as cameras, alarm panels and locks already did; a tablet cannot switch what it may not see. New: `COMMANDS_ENTITIES`, the entities that may be switched once commands are on; nothing listed opens none.
- Commands on in production (2026-12-24, v0.22.0, owner's go; see the step 10 status). A tap from a signed-in phone or tablet on a real device has not been tested yet: it is the first step of the device tests. Correction found on the way: the dashboard's Home Assistant user has been a normal, non-admin user since it was created, not a read-only one, so until now only the backend (commands off) kept it from switching, not Home Assistant as the step 10 design said.
- Released v0.23.0 (2026-12-24): found by tapping every control, in a browser paired with production (12 real lamps, on and off) and against a fake Home Assistant.
  - A paired tablet could not be unlocked: the backend locked it, but its screen showed the lock only with the child lock switched on as well. It now always shows the backend's lock, with the unlock method and time a person set. A new tablet's setup no longer asks for a child lock.
  - Buttons that only answered "not available" now work: a room's lights at once, the lights outside, all air conditioning or heating off, previous and next track. Each device is its own command, checked by the backend like a single tap. A room is outside by its name or its floor's name.
  - A climate device in fan-only, heat/cool or an unknown mode made its room fail to draw. Fixed; a device shows only the modes and fan speeds it has, and no presets it does not have.
  - Nothing made up is left on a real house's home screen: no watering card, and the evening card takes its times from Home Assistant's sun and its state from the real lights.
- Released v0.23.1 (2026-12-25, owner's go):
  - A tap for several devices is one command and they switch together. In v0.23.0 each waited for the one before it, about 15 seconds for ten lamps, and each counted as a tap, so a tablet could reach its limit of 20 a minute with half the lamps switched. "All lights off" switches them together as well.
  - A sensor inside a freezer or fridge (by its name and a reading below 10°) is no longer shown as its room's temperature.
  - Long session, on a computer against a fake Home Assistant: 18 minutes with 12 changes a second, moving between screens; memory stayed at 4.4 MB and no page errors. The devices themselves are still to be tested.
- Released v0.23.2 (2026-12-25, owner's go), after a first test of heating and air conditioning on the real devices:
  - A thermostat that took about 8 seconds was answered with "The device did not report a change", although it had changed. Heating and air conditioning now have 15 seconds, and their own state decides.
  - The temperature picked on the screen stays there meanwhile. It jumped back to the old one as soon as the device reported anything else.
  - A second change to the same device is accepted while the first is still on its way, and slow devices no longer take up the places for other commands.
- Released v0.24.0 (2026-12-25, owner's go), after a first test of a real speaker group: each speaker of a group that plays has its own volume slider. Before, only the group's volume could be changed.
- Released v0.25.0 (2026-12-25, owner's go), after a check of the design on every screen size:
  - A lamp that can dim has a slider on its tile, on or off. A slider let go several times in a row sends only its newest value once the backend takes the next command, so nothing is refused for being too quick (also volume and temperature).
  - Music in the room screen, and Home Assistant's scenes as buttons on the home screen and in their room. A person chooses the scenes in the settings (second tap); starting one asks for a second tap, and on a tablet for the household PIN.
  - Volume has a line of its own. A computer shows lights and music beside the floor plan, as a landscape tablet does, with the Tonight card under the plan. Cards on the energy screen fill the gaps under shorter ones.
  - Fixed: a lamp just tapped kept showing its old state in Chrome until something else was tapped (the button had the focus); text over the ring of the daily balance; one long word in the calendar breaks with a hyphen; readable days under the outage chart.
- Released v0.25.1 (2026-12-25, owner's go):
  - Home Assistant's scripts can be buttons too, with the same safeguards as scenes: a person chooses each one, starting asks for a second tap, a tablet needs the scenes right and the household PIN. The button says when the script runs and waits for its end. Risk accepted by the owner: a script can do what the dashboard itself has no command for, such as opening a lock.
  - A tablet learns only of the scripts that have a button.
  - Choosing a scene or script is one tap instead of two: only a signed-in person gets there, and starting one asks anyway. Enabling a switch still takes two, because a switch is then one tap.
- Released v0.26.0 (2026-12-25, owner's go): an open screen follows a new release by itself. Every minute an unused screen compares the build it runs with the one the backend serves, and reloads when they differ (`app/frontend/js/update.js`). Until now it kept the old version until someone reloaded it.
- Released v0.26.1 (2026-12-25, owner's go): an edit could be lost when the live connection was made again while its save was still on its way or had failed, as on a slow phone connection; it is now kept. The settings no longer say that the dashboard only reads from Home Assistant, but whether commands are on or off; a switch is drawn as before and can be touched 44 px high instead of 36. Found while going through every live screen. The open items of this plan checked again: what a computer and the iOS simulator can prove is done and ticked, the tablet and the phone stay open.
- Released v0.42.0 (2027-01-01, asked for by the owner): the cover of the song on the music card, in the list of speakers and in a room. Without one, the speaker icon as before.
- Released v0.42.1 (2027-01-01): after a reload the top of the page could stay empty until a scroll, on a tablet with Safari 15. The page is now higher than the screen from the start.
- Released v0.43.0 (2027-01-01, asked for by the owner): a paired device rings aloud when somebody is at the door, per device on or off, and the settings warn when another event is chosen than the doorbell's own.
- Released v0.43.1 (2027-01-01, asked for by the owner): every setting is under a heading of its own: the sound of the doorbell, the night screen, and waste and parcels. v0.43.0 itself was not put in production.
- Released v0.44.0 (2027-01-01, asked for by the owner): a favourite plays on the speaker or group chosen next to it, per device.
- Released v0.41.0 (2027-01-01, owner's go), the seventh part: readable and usable for everybody.
  - Muted text on a tinted card, white icons on light orange and teal, and everything that was made paler by dimming it now meet WCAG AA. A lamp on a locked device no longer fades with its state.
  - "Increase contrast" in the device's own settings works: darker muted text, and lines and switches that stand out.
  - Buttons that had the same name say what they belong to, and the focus goes back to where it was after the doorbell or a timer.
  - With the largest text, nothing is cut off at 320 px.
- Released v0.40.0 (2027-01-01, owner's go), the sixth part:
  - Costs as bars: the last 31 days, the last 13 months, or this year's months beside last year's, from Home Assistant's own long-term statistics.
  - Lamps on their own place in the floor plan: hung and dragged in the floor editor, switched with a tap on the plan.
- Released v0.39.0 (2027-01-01, owner's go), the fifth part:
  - Earlier settings: the last 15 versions of the household's settings, each with what was changed, to put back from the settings.
  - While Home Assistant is away, a page that opens shows the house as it was and since when, and no longer only a waiting message. The backend has those states in memory; nothing is kept on a device.
  - While the dashboard's own server is away, a page of its own shows instead of the browser's error page, and goes on by itself once the server is back.
- Released v0.38.0 (2027-01-01, owner's go), the fourth part:
  - Kitchen timers, per device: several at once, with a name, the time left on the start screen and the night screen, and a sound and the whole screen when one is ready. They survive a reload, and a page with a running timer does not load a new release.
  - The air in a room: temperature, humidity and CO2 now, and their last 24 hours from Home Assistant's own statistics.
  - Rights per room: a paired device can be limited to the rooms a person ticks.
  - The size of the text, per device: normal, large or largest.
- Released v0.37.0 (2027-01-01, owner's go), the third part:
  - Leaving or bedtime: a sheet with what is still open or on, and one button that turns off what is ticked. Heating is not ticked by itself.
  - Undo, for a few seconds after a tap that switched several devices, paused music or changed the climate: each device goes back to its own brightness and mode.
  - Doorbell: when somebody rings, the door is on the screen for a minute, over the night screen too. Home Assistant's own doorbell events are found by themselves, another event or sensor is chosen in the settings.
  - Favourite radio stations on the music card, by name; only a person adds them, and a paired device never gets their address.
  - On/off helpers of Home Assistant as switches on the lights card, each one chosen by a person. A paired device needs the household PIN for them.
  - What a thing is (a lock, a temperature, a doorbell) comes from its state, and no longer from Home Assistant's list of entities.
- Released v0.36.0 (2027-01-01, owner's go), the second part of the improvements the owner chose:
  - Weather: when it starts or stops raining, twelve hours and six days, from Home Assistant's own forecast.
  - Appliances: the washing machine, dryer and dishwasher, found by their id or chosen in the settings, also by what a smart plug uses.
  - Solar power that goes back to the grid shows on the home screen after a minute, with a hint when an appliance could use it. The energy screen says what comes from or goes to the grid now.
  - Parcels on their way, when the next one comes, and what waits to be collected, on the evening card.
  - A night screen, per device: dark with the clock, the temperatures, tomorrow's waste and first appointment (only where the calendar may be seen). On by default at night on a paired device; smoke, gas, carbon monoxide and water keep the dashboard on.
  - A list helper reaches a browser only when the dashboard uses it, and the sensor of a single parcel never does.
- Released v0.35.0 (2027-01-01, owner's go), the first of the improvements the owner chose from a list:
  - A card that is only there when something needs a look: smoke, gas or a leak, a device that reports a problem, a door or window open for half an hour, a battery under 20% (never a phone's), a device in a room that has not answered for 15 minutes. The most urgent first; several silent devices are one line. While editing the layout every line can be switched off, and on again.
  - Each device has a start screen: home, energy or network. A paired device goes back to it after 10 minutes without a touch and closes what was open; this can be switched off, and on for a phone.
  - The evening card says what waste is collected today and tomorrow, from a calendar in Home Assistant.
  - `/healthz/data` tells monitoring whether Home Assistant's data arrives.
- Released v0.34.5 (2027-01-01, owner's go), after a look at every screen on an iPhone and an iPad, a security review and a search for everything that missing data stops:
  - Every screen fits a width of 320 px (a small phone, or a larger one with its display zoomed in). Dropdowns look the same in every browser. In the floors and rooms editor a room has its floor and place under its name on a phone, a button inside an editor says Close and only the one on top says Done, and moving something keeps it in view. The page starts in the right theme at once. On a home screen the dashboard has a name and an icon of its own.
  - A device that unlocks with its PIN stays locked after 20 wrong tries, until a person sets a new PIN or chooses to unlock it with a hold.
  - Letting a new device in asks for a sign-in in the last 10 minutes, as PINs and rights already did.
  - The log says that someone signed in or out, that a device was let in, renamed or removed, and that the settings were saved: with opaque ids, without a name or a value.
  - Signing out gives the refresh token back at the identity provider. Two more response headers; live data without sign-in answers only on the machine it runs on; installing a package never runs its scripts; an update of the sign-in library always waits for a person.
  - Missing or odd data stops nothing but itself. A card, or a part of the settings, that cannot be drawn says so in its own place, and the diagnostics list what it was; until now one value nobody foresaw froze the whole dashboard. A person's picture that does not come leaves the icon instead of a red bar over the top buttons, and that bar can be closed. On the server something odd from Home Assistant is left out.
  - What is not known is said, not guessed. A door sensor that does not answer is no longer "closed", lamps and heating that do not answer are no longer "off", and a room with several doors shows the open one. Cards with nothing to say are left out, and so is car charging in a live house, where the settings offered the sensors of the demo.
  - What fails for a moment, during a release or on a bad network, is asked again within seconds. Who is signed in, the settings, the lock, the devices and the calendars were asked once.
  - A settings or lock file that is damaged, or on a volume that does not answer, stops the start. It counted as empty, and the next save would have wiped it.
- Released v0.34.4 (2027-01-01): no text assumes a tablet or a wall any more. A paired device is called a device, whatever it is, in both languages and in the docs. Only the words changed.
- Released v0.34.3 (2026-12-31): the costs keep the date of the totals they are made of. In the first minutes after midnight the card showed yesterday's amounts under the new day, month or year, and then none at all until Home Assistant had counted something. At the real turn of the year it went right.
- Released v0.34.2 (2026-12-30, owner's go): on a screen narrower than about 335 px the tiles with the power of now on the Energy screen stand under each other; the second one stuck out of its card. Wider screens stay the same.
- Released v0.34.1 (2026-12-30): two repairs. Costs or meter readings that are added to Home Assistant for earlier days now move the first day on the costs card within a day; until now only a restart did. On an iPhone the page behind a sheet moved when the keyboard opened and stayed there; closing the sheet puts it back.
- Released v0.34.0 (2026-12-30), request of the owner: the costs card shows today, this month or this year, with the dates beside its title; each device remembers its choice. A sensor with an amount counts one of the three, which its name says or a person chooses. A line that Home Assistant has counted for part of the period only says from which day.
- Released v0.33.0 (2026-12-30): every cost comes from a Home Assistant helper or sensor or is typed in the dashboard, as the household chooses per item; a price counts times today's use. Number helpers reach the browser only with money or a price as their unit.
- Released v0.32.0 (2026-12-30): a tablet or phone measures its own speed and shows it under Settings, Maintenance, beside the budgets of `docs/device-testing.md`: Safari there has no console, so until now these checks could not be done. Times and counts only, kept on the device.
- Released v0.31.0 (2026-12-29), requests of the owner:
  - The daily balance has the use at night, 22:00 to 06:00, of the last night that is over.
  - A card with what today cost: electricity, gas and water, less what was fed back, the supplier's feed-in costs, and the fixed costs of a Dutch energy contract and water bill. Each from Home Assistant (its Energy settings, a sensor or a helper) or typed in the settings. The dashboard holds no rates of its own. Without an amount there is no card.
  - The gateway card has space between its parts, and says how long it is up in days.
  - A sensor chosen on one device shows at once on another, and the network shows right away also when its data arrives first.
  - A screen that opens just after the backend started has its energy totals after seconds instead of 5 minutes.
- Released v0.30.1 (2026-12-29), found by the owner while checking the devices:
  - The home screen could open on another floor than the ground floor. It started on a fixed floor id, the demo's; the first floor a household adds by hand gets that same id. It now looks for the ground floor (section 2.7).
  - A new PIN for a tablet is typed twice, and saved only when both are the same. The keyboard works on the PIN pad, and the settings stay where they were when it closes.
  - Home Assistant without a single area gave no home screen; it now gives one empty floor to add a room to.
- Released v0.30.0 (2026-12-29), three requests of the owner after the 24 hours on the tablet:
  - A minus and a plus beside every volume slider, one step per tap. Several quick taps count up at once on the screen; the speaker gets the last value.
  - The daily balance says of how much each share is, such as "2 of 10 kWh used, not from the grid" and "2 of 3 kWh solar, used at home". The percentages were right, but a small one next to a large one looked like a mistake.
  - The build date in the settings is written with the day first.
- Tested on the real tablet (2026-12-28 to 29, v0.29.0): 24 hours with the screen on. The view was still live and as fast as at the start. Whether the page reloaded in between was not watched. The backend ran on without a restart, a lost connection to Home Assistant or an error; its memory went from 34 to 36 MB.
- Released v0.29.0 (2026-12-27, owner's go): parts of a floor linked to Home Assistant areas, a look per room, and the house on the energy screen linked to rooms (section 2.7). A garden on a floor was only a drawing until now, next to the garden that is a room. In that drawing the name of a garden behind the house now stands on the garden instead of on the roof.
- Released v0.28.1 (2026-12-27): switching a room's lights or the lights outside said "The device did not report a change" while every lamp had switched within a second. It happened when a light group and its own lamps were switched in one tap: Home Assistant then reports the change under one of the two commands only. A light now also counts as done when it is on or off (and as bright) as asked; one that is not still gives the message after 5 seconds.
- Released v0.28.0 (2026-12-27, owner's go), after the owner's review of the four screens:
  - Floors, the cards on the home screen and the house on the energy screen can be arranged by hand, with buttons or by dragging (section 2.7). A floor and the plot are seen from above, on a grid.
  - New parts: terrace, balcony, stairs, hallway, garden, pool, carport and shed on a floor; around the house also an extension, paths, trees, hedges and solar panels on the ground. Panels are chosen per roof, watering per garden.
  - The floor plan is a see-through 3D model.
  - The automatic layout is what it was: nothing moves for a household that arranges nothing.
  - The moving energy lines have a layer of their own and move in small steps, so a screen redraws less: 39% of a processor core became 6% on a computer. Not measured on a tablet.
- Released v0.27.1 (2026-12-26), after a run on Safari 15's own engine (`docs/testing.md`):
  - After a touch no button wears the blue focus ring any more; a sheet's close button did. A key brings the ring back.
  - On the network map the lines between two points pass beside the names under them, and a wireless link has its own lane next to a cable.
- Also in v0.27.1 (2026-12-26, owner's go), after a second security review from outside. Most of its points were already closed; what it and the check of the code against it still gave:
  - Sign-in and pairing: nothing is kept on the server for a sign-in under way, and at most 100 devices pair at once, where one that is waiting keeps its place.
  - Signed out, a phone forgets its copy of the configuration; the setup does not start again for that. Safari's back button, and a tab it reopens after the session ended, go to the sign-in page; they stayed blank. Found in Safari on a simulated phone, where signing in, out, back and in again now works.
  - What Home Assistant answers is measured while it is read; a camera image leaves the memory after its few seconds; a browser that stops reading its live stream is let go.
  - The names of entities hidden in Home Assistant stay in the backend, not only their states. A tablet does not learn which private entities a person put in a room. A removed tablet's settings and PIN hashes are deleted, but not while the list of paired devices cannot be read: a storage hiccup at a start costs no tablet its rights.
  - The export says what is in it. The privacy check fails on a file type it cannot read. The lint tools' `minimatch` is updated. The residual image findings of 2026-12-01 are fixed in production (`docs/security-and-privacy.md`).
  - The whole history (95 branches, 40 tags, every pull request) scanned again for private data: nothing found.
- Released v0.27.0 (2026-12-25, owner's go):
  - Signing in with a Home Assistant account is a server setting (`AUTH_MODE=hass`, decision A6), off in production. Built from the source of Home Assistant 2026.12.3 and tested against it, running for real: the owner and an ordinary account, a wrong password, made-up and stolen codes, an account switched off, signing out, Home Assistant away. A later release may break it; the README and `docs/deployment.md` say so.
  - A live dashboard never shows the demo's invented house any more. It did when the first answer of its server failed, or when the page changed while it loaded; now it says that it is waiting and asks again.
  - The weather shows in a live house, from Home Assistant's weather entity; only its word and temperature leave the backend.
  - Everything that did nothing is gone or works: "More in Home Assistant" in a room, Sound, playlist and loudness on the music screen, and Details on the energy screen are removed (none of them was built); the tiles for house, solar and battery now lead to their card; the network screen no longer calls itself a demo; the settings no longer offer a sign-in that the server does not have; approving a tablet says 3 days instead of 30. A test fails when a control without a function, or a word of the demo on a live screen, comes back.
  - A phone on its side: the camera cut-out no longer covers text, on the page, the menu and in a sheet.
  - Checked in Safari on a simulated phone, upright and on its side: the setup, holding to unlock, dimming, pulling a sheet closed, moving a card, and following a new release by itself.
  - Still in the demo alone, as designs without anything live behind them: the watering card, the alarm chip, the camera event chip, the string lights, the batteries of phones, the inverter's explanation on Energy and the Resilience tab on Network.
- Released v0.25.3 (2026-12-25): the music card shows no volume for a speaker that is off. It showed 0, but Home Assistant does not say the volume of a speaker that is off; a room's sheet already left it out.
- Released v0.25.2 (2026-12-25), after two real speakers played at once and a look through every screen with real data:
  - The biggest users of the day go by the device's name. They were called after the meter, such as "Energy consumed", the same for several devices; the sensors in the energy settings had the same problem.
  - The drawing on the energy screen leaves out what the house does not have (battery, generator, watering), with the lines that led to no label.
  - A stream without a title said "Nothing playing" while it played. With nothing playing, the music card no longer shows an unavailable speaker when another one works. A speaker named after its room no longer names the room again.
  - A room that is linked to Home Assistant but has nothing to operate no longer asks for an area.
- Later that day: an outside review's findings checked against the code. Fixed with tests: free-text states with an embedded address, coordinates or token; entities hidden in Home Assistant (people and the Energy settings' sensors excepted); a removed tablet clears what it received as soon as its stream is refused; the image is scanned before it is published; plain http to Home Assistant only on a trusted network; a wider privacy check with a history mode. Already accepted: per-client rate limits (7.4). Left for the owner: how much of the household-specific history the public docs keep.

## 12. Open questions / required inputs

Resolve these at the appropriate gate; do not block the planning document on details that can safely wait.

- [x] Provide `dashboard-architecture.png`. The file no longer exists; the owner supplied an equivalent diagram on 2026-11-15, redrawn as text in `docs/architecture.md`.
- [x] Confirm the four reference screenshots are available as project assets. Supplied in the session; kept out of the repository because they show another household.
- [x] Confirm approved home layout/floor-plan source. Decision 2026-11-15: no real floor plan; the plan is generated from the rooms the user configures (section 2.7).
- [x] Confirm permission and scope for read-only `ha-mcp` discovery. Used read-only since Phase 0; every discovery result recorded as counts and key names only, never names or addresses.
- [x] Confirm whether dashboard is a separate service or a sidecar. Decision 2026-11-15: a separate Deployment (section 2.6).
- [x] Owner: confirm the namespace decision A8 (own namespace, as deployed) as authoritative (section 2.6). Confirmed 2026-11-23.
- [x] Confirm desired LAN/VPN access enforcement point during Phase 3 review. Direction 2026-11-15: forward auth at the ingress. Replaced 2026-11-17: OIDC by the backend (or a Home Assistant account), live in the preview since 2026-11-18.
- [x] Owner: which other screens should wait for the household PIN on a paired tablet? Already behind it: calendar events, who is home, the Network tab. Candidates, each visible to a guest today: (1) camera events and, once shown, images; (2) alarm and lock states, once shown (whether the house is armed or empty); (3) the motion timeline and "motion now" on the plan (where people are); (4) energy history (daily routine, absence); (5) what is playing; (6) the paired-devices list under Settings (names, last seen); (7) room and device names on the plan (the house layout). Recommendation: 1, 2 and 6 behind the PIN; 3, 4, 5 and 7 stay, a guest uses them and they say little without the calendar and presence. Asked 2026-12-20. Decided 2026-12-24: as recommended ("what you suggested"), and the tablet must be safe to leave with guests. Built in v0.22.0; a person can still show a camera, alarm panel or lock to guests.
- [x] Confirm minimum browser versions after checking the tablet's installed iOS/Safari version. Safari 15.6.8, read on the tablet by the owner on 2026-12-29, so Safari 15 stays the floor.
- [x] Follow-up, approved 2026-11-27 (review of 2026-11-26): the live-state filter as an allowlist for every domain, not only people, trackers and zones. Built 2026-11-29.
- [x] Follow-up, approved 2026-11-27: picture responses `private, no-cache` (revalidated, so a removed device stops showing a picture at once), with a test that a removed device's next picture request is refused. Built 2026-11-29.
- [x] Follow-up, approved 2026-11-27: choose which people the dashboard shows. Built 2026-11-29 (Settings, People).
- [x] Owner: create a long-lived token for the dashboard's own Home Assistant user, so it no longer shares another application's token (decision A3, review item 10). Done 2026-11-27: sealed from the owner's file without being shown, deployed; checked in the cluster that the mounted token is the new one and differs from the other application's, and that the dashboard connects. The plaintext file is deleted; the revocation check is optional (`docs/deployment.md`, step 6).
- [x] Phase 2: which Zigbee integration the dashboard reads, and which fields the UniFi and Zigbee integrations expose through Home Assistant. Answered 2026-11-25 (step 8): ZHA; what each integration gives a non-admin user, and what it does not, is in `docs/phase-2-architecture.md`, step 8.
- [x] Phase 2: whether speakers report the grouping capability, and how group membership is learned (section 2.12). Answered 2026-11-29 (step 9): many do not; members are chosen by the household.
- [x] Phase 3: NetworkPolicy is enforced and can hold for Home Assistant too (checked before the rollout). (Answered 2026-11-16: an identity provider's normal login page may not work in Safari 15 while its simplified page does.)

## 13. Definition of done

The project is complete when all three phases pass acceptance criteria and approvals; the dashboard reproduces the four approved views; English/Dutch switching is immediate; theme modes behave correctly and remain readable; the iPhone layout hides large artwork in favor of a usable compact interface; Tablet and phone have been tested; required integrations work through REST and WebSocket; local-first and VPN-only access rules are verified; HA API traffic stays inside the cluster, between the dashboard and Home Assistant namespaces only; and public repository, CI, images, logs and documentation contain no secrets or household-identifying information.
