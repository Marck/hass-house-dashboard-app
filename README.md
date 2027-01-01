# Home Assistant house dashboard

A custom dashboard for Home Assistant: a whole-home overview with an interactive floor plan, a room detail sheet, an energy screen and a network screen. English and Dutch, light and dark.

**Status: in production (Phase 3).** A small Node backend serves the UI with sign-in (an OIDC identity provider, or Home Assistant accounts) and device pairing for a screen everyone uses. In demo mode it shows synthetic data; in live mode it reads Home Assistant. Device commands (allowlisted service calls, step 10) are built but off by default: only `COMMANDS_ENABLED=true` turns them on, for the entities in `COMMANDS_ENTITIES` ([deployment](docs/deployment.md)). In production they are on. Step status: [PROJECT_PLAN.md](PROJECT_PLAN.md), section 11.

## Features

- **Home:** people, status chips, a floor plan per floor with lights, motion, doors and warnings, and lamps on their own place that a tap switches, and cards for lights and climate, music and the evening, which also says what waste is collected tomorrow and which parcels are on their way.
- **Weather:** when it starts or stops raining, the next twelve hours and the coming days.
- **Appliances:** what the washing machine, dryer and dishwasher do, and when solar power goes back to the grid: a good moment to start one.
- **Night screen:** a device nobody touches goes dark at night and shows only the clock, the temperatures and what matters tomorrow. A tap brings the dashboard back; smoke, gas or a leak does too.
- **Attention:** a card that is only there when something needs a look: smoke or a leak, a device that reports a problem, a door open for half an hour, a battery under 20%, a device that stopped answering.
- **Kitchen timers**, several at once, and **a day of the air in a room**: temperature, humidity and CO2.
- **When something is away:** while Home Assistant restarts, the dashboard shows the house as it was and since when. While its own server is away, it says so on a page of its own and goes on by itself.
- **Leaving or bedtime:** what is still open or on, and one button that turns off what is ticked. A tap that switches several devices can be undone for a few seconds.
- **Doorbell:** when somebody rings, the door is on the screen for a minute, over the night screen too.
- **Week:** Monday to Sunday from the calendars you choose, each in its own colour; items whose title starts with 🔒 show as Private.
- **Music:** one card for every speaker that plays, with the cover of the song, tabs or a list, speaker groups, temporary groups and a stop casting button per target. Favourite stations have a button of their own and play on the speaker or group you choose there.
- **Room sheet:** climate with a target temperature for AC and heating, lights, motion history, switches.
- **Energy:** property overview, battery, daily balance with the use at night, what today, this month or this year cost, with bars per day or month beside last year, consumption, and in the demo an EV charging card.
- **Network:** a map with All, UniFi and Zigbee views, device details and uplink diagnostics.
- **Yours to arrange:** floors, rooms, the areas and entities behind each room, the shape of each floor with its terrace, stairs, garden and more (linked to a Home Assistant area or just drawn), the place of every card, and the house on the energy screen, all from the UI.
- **For any screen in the house:** a tablet on the wall or the table, a computer or a phone. It works from Safari 15 on; a phone gets a layout without the large artwork.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Mocked UI on synthetic data | Approved |
| 2 | Live Home Assistant through a small backend, run locally | Built; device tests open |
| 3 | Deployment on Kubernetes | In production since 2026-12-21; device commands on since 2026-12-24 |

Requirements, decisions and the approval log are in [PROJECT_PLAN.md](PROJECT_PLAN.md).

## Requirements

| To | You need |
|---|---|
| Run the dashboard | Node 26 or podman for the backend; for the demo alone any static file server, the example below uses [uv](https://docs.astral.sh/uv/) |
| Run the checks | podman or docker, or Node 26 |
| Use it | Safari 15 or newer, or a current Chrome, Edge or Firefox |

The demo needs no account, API key or token. Live mode needs a Home Assistant token of a dedicated non-admin user, and a way to sign in: an OIDC identity provider or the accounts of Home Assistant itself; see [docs/deployment.md](docs/deployment.md).

**Signing in with a Home Assistant account was built and tested with Home Assistant 2026.12.3, and may break with a later release.** Home Assistant makes no promise about how its sign-in behaves for other programs. OIDC does not depend on it.

## Run it locally

The frontend has no build step and no dependencies (the backend has one, `oauth4webapi`, for signing in). Serve `app/frontend`:

```bash
uv run --no-project scripts/serve.py
```

Then open <http://localhost:4173>. To run it the way the cluster does, through the backend in a container:

```bash
podman build -t dashboard:dev .
```

```bash
podman run --rm --read-only -p 8080:8080 dashboard:dev
```

Then open <http://localhost:8080>. With Node 26 installed, `npm start` does the same without a container.

The `uv` script also prints an address for a tablet or phone on the same network; see [docs/device-testing.md](docs/device-testing.md). Add `--local` to keep it on your own machine. The demo holds no real data.

## Using the dashboard

| Where | What it does |
|---|---|
| Language button, top right | Switches between EN and NL at once |
| Theme button | Light, Dark or Automatic (dark while the sun is down). On a phone, language and theme are in the settings |
| Edit layout, left of the language button | Move cards by dragging or with buttons, also to another column or row; hide and restore cards; reset the layout (a second tap confirms); open the data sources |
| Edit, in the floor plan card | Add, rename, reorder and remove floors and rooms; move rooms between floors; arrange a floor seen from above: drag and resize rooms, and add a terrace, balcony, garden, pool, stairs, hallway, carport or shed. Hang the lamps of the chosen room on their own place, and a tap on the floor plan switches them; a lamp without a place stays a small dot. Link a part to a Home Assistant area and it becomes that room, with its devices; choose per room what it looks like and with that whether it is outside |
| Edit house, on the energy screen | Arrange the plot seen from above: drag the house and everything around it to its place and resize it; add gardens (front, back or both), terraces, paths, a pool, trees, hedges, an extension, sheds, a carport and solar panels on the ground; name them; choose which roofs have solar panels and which gardens have watering; choose floors and roof, and turn the drawing. A garden, terrace, path, pool, extension, shed or carport can open a room: it then lights up when a lamp there is on |
| Room settings, in a room | Name, floor, linked Home Assistant areas, and which entities the room shows |
| Settings, the gear at the top right | Three tabs. This device: language, theme, the size of the text, the start screen, whether it goes back there after 10 minutes without a touch and the night screen (both on by default on a paired device), whether it rings aloud when somebody is at the door (Doorbell; on by default on a paired device), and child lock. Household and Maintenance: which calendars the Week card shows and their colours, which calendar says when waste is collected, whether parcels show, which appliances the home screen has, which scenes and helpers have a button, the doorbell and its camera, the UniFi and Zigbee network sources, which speakers, speaker groups and favourite stations the music card has, export and import, diagnostics, how fast the device is, and the version and commit that is running |
| First start on a clean device | A short setup: language, theme, rooms, optional features and child lock. Connection and sign-in are shown as designs. It runs once; everything in it is also in the settings |
| Attention card, on the home screen | Tap a line to open its room. While editing the layout every line has a switch: off means it is not reported any more |
| Costs card, on the energy screen | What today, this month or this year cost, with a switch on the card: electricity, gas and water, less what was fed back, and the fixed costs. See [Costs](#costs) |
| Settings, Maintenance, Earlier settings | The last 15 versions of the household's settings, with what was changed after each. "Put back" asks for a second tap, and what it replaces can be put back as well. Changes within ten minutes count as one |
| "Timer", on the home screen | Starts a kitchen timer on this device, with a name if you like. At the end the whole screen says so and it sounds for a minute. Keep the dashboard open: a device that sleeps, or is on silent, makes no sound |
| A room | Its lights, climate, music and switches, and what its sensors measure now with the last 24 hours (Home Assistant keeps these for sensors with a state class) |
| "Leaving or bedtime", on the home screen | Lists open doors, lamps, music, air conditioning and heating that are on, and appliances that run. Heating is not ticked by itself. "Undo" stands at the bottom for a few seconds |
| Music card | Shows the cover Home Assistant has for the song, or the speaker icon without one (Settings, Music, Artwork). Tabs appear when several speakers play; "Group speakers" makes a temporary group from speakers that support it; "Stop casting" stops the selected speaker or group only |
| Lock, shown while the child lock is on and always on a paired device | Press and hold for 3 seconds, or enter the PIN, to unlock |

### Costs

The card shows **Today**, **This month** or **This year**, always until now, with the dates beside its title. Each device remembers its choice. A line that Home Assistant has not counted for the whole period says from which day it has ("from 12 Mar").

Below the amounts are bars: under Today the last 31 days, under This month the last 13 months, and under This year each month of it, with last year's in grey beside it. Tap one, or use the arrows, for its amount. They are counted from Home Assistant's own long-term statistics, so they go back as far as those do; a day or month of which a part is missing has no bar.

Under Settings, Household, Costs, every item takes its amount from Home Assistant or from what you type:

| Item | Choices |
|---|---|
| Electricity, fed back, gas, water | Automatic, a helper or sensor with a price (EUR/kWh, EUR/m³), a sensor with an amount, or a price typed here |
| Feed-in costs (terugleverkosten) | A helper or sensor, or typed: per kWh, day, month or year |
| Supply charges, grid charges, water standing charge, energy tax reduction | A helper or sensor, or typed: per day, month or year |

- **Automatic** uses the prices in Home Assistant's Energy settings (Settings, Dashboards, Energy), also when they change during the day. This is the best choice when they are there.
- **A price** is multiplied by what was used in the period, always as the price is now. Only Automatic knows what it was before, so with a price the bars of the past are at today's price too. The fixed costs always are.
- **A sensor with an amount** needs a currency as its unit and counts one period: a day, a month or a year, starting at 0 again each time. The dashboard takes the period from its name ("Monthly gas cost"), and you can change it. Under the other two periods the card says so and shows no total.
- **A helper** is a number helper (Settings, Devices and services, Helpers) with a currency (EUR) or a price (EUR/kWh, EUR/m³, EUR/month) as its unit. When the unit does not name the period, the dashboard takes it from the name ("per month", "per jaar"); check it in the settings, which show the amount as it counts.

The card shows once electricity, gas, water or what was fed back has an amount. The dashboard holds no rates of its own, so none can become outdated.

Prices as on a Dutch bill: per kWh and m³ enter what you really pay, including energy tax and VAT (water: including tap water tax and VAT). For the return to the grid, enter the compensation per kWh. Net metering, which made a returned kWh worth the full price, ended on 1 January 2027.

Feed-in costs get their own line and can be more than the compensation. Leave them empty when the price in Home Assistant already has them taken off. The fixed costs count for every day of the period, today included; the energy tax reduction goes off the total.

Rules the UI follows:

- An element with no entity configured is hidden. That is not an error.
- A configured entity that does not exist shows "Entity not found" with its ID.
- All configuration happens in the UI. There is no YAML or file editing. Export and import cover backup and moving to another device.

In live mode (`DASHBOARD_MODE=live`) the dashboard shows Home Assistant's areas as rooms, with their lights, switches, climate, speakers, doors, motion and temperatures, updated as they change, plus people by zone, energy, gas, water, the network, music (speakers and Cast groups) and the chosen calendars (see [deployment](docs/deployment.md) for CalDAV). With commands on (`COMMANDS_ENABLED`, see [deployment](docs/deployment.md)) it switches them too. What Home Assistant does not provide is left out: no weather without a weather entity. Some parts exist in the demo alone, as designs: the watering card, the EV charging card, the alarm chip, the camera event chip, the string lights, the batteries of phones, the inverter's explanation on Energy and the Resilience tab on Network.

With sign-in on, the configuration is kept by the backend and shared by every phone and tablet; the first person to sign in brings the configuration of their browser along. Without sign-in (the plain demo) it stays in the browser (`localStorage`), per device. A paired device shows the household's configuration and has no edit buttons; the layout is changed on a phone. Its own settings (language, theme, child lock) stay on the tablet.

The child lock is for a screen within reach of small children. It belongs to the device, blocks controls at a level you choose, and locks again by itself. It guards against accidents; it is not a security feature. A paired device always has the lock: the backend keeps it, and a signed-in person sets how it opens and when it closes under Settings, Devices.

## Verify

```bash
scripts/verify.sh
```

This runs ESLint, Stylelint, the unit tests and the privacy check in a container (podman by default, `ENGINE=docker` for docker). With Node 26 installed, `npm ci && npm run verify` does the same. Details are in [docs/testing.md](docs/testing.md).

CI runs the same command on every pull request and on manual dispatch.

## Project layout

```text
app/frontend/        the dashboard: index.html, css/, js/ (no build step)
  js/fixtures/       synthetic demo data
  js/config.js       the user's configuration and every edit operation
  js/music.js        speakers, groups, what is playing where, and the commands on one target
  js/model.js        pure helpers between data, configuration and views
  js/views/          one string renderer per screen or sheet
tests/unit/          unit tests, run with node --test
scripts/             verify.sh and the privacy check
docs/                architecture, design system, testing, deployment, privacy
```

## Deploy on Kubernetes

One container image for demo and live mode. The owner's own installation runs it with a chart in a separate, private Helm repository. There is no public hosted demo. The image, how to run it with podman, what a live installation needs and its design are in [docs/deployment.md](docs/deployment.md).

## Contributing

1. Branch from `main` and keep the change small.
2. Run `scripts/verify.sh` until it passes.
3. Read your diff against [docs/security-and-privacy.md](docs/security-and-privacy.md): synthetic labels and generated ids only.
4. Open a pull request. CI runs the same checks.

New UI text goes into both `js/i18n/en.js` and `js/i18n/nl.js`; a test fails when they differ.

## Documentation

- [Architecture](docs/architecture.md)
- [Design system](docs/design-system.md)
- [Testing](docs/testing.md)
- [Testing on a real tablet or phone](docs/device-testing.md)
- [Deployment](docs/deployment.md)
- [Phase 2 architecture (proposal)](docs/phase-2-architecture.md)
- [Security and privacy](docs/security-and-privacy.md)

## Credits

The layout and the idea come from the dashboard that Reddit user [Dry_Eggplant6329](https://www.reddit.com/user/Dry_Eggplant6329) ([superlab-by-supbrt](https://github.com/superlab-by-supbrt) on GitHub) presented in [I will present my dashboard](https://www.reddit.com/r/homeassistant/comments/1xkaysg/i_will_present_my_dashboard/) on r/homeassistant. Thank you for the inspiration. This project is an independent implementation: it contains none of that dashboard's code, images or data.

## Privacy

This repository is public. It contains synthetic labels and generated ids only: no real floor plan, names, addresses, entity ids or credentials. Read [docs/security-and-privacy.md](docs/security-and-privacy.md) before contributing.

## License

[MIT](LICENSE), copyright the hass-house-dashboard-app contributors.
