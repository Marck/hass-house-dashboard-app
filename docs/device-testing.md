# Testing on a real tablet or phone

The targets are a tablet (Safari 15, the oldest browser supported) and a phone. An emulated viewport on a desktop is not a substitute: it uses a different browser engine and has no touch. Safari 15's engine itself passed on Linux (`docs/testing.md`, 2026-12-25); what is left for the tablet is touch, speed, the installed app and the cookies.

## Get the dashboard on the device

**From a checkout, on the internal network:**

```bash
uv run --no-project scripts/serve.py
```

It prints an address to open on the device. Both must be on the same network. On macOS, allow incoming connections for Python when the firewall asks. Responses are never cached, so a reload always shows the current files. Add `--local` to listen on the development machine only.

This serves the demo, which holds synthetic data only.

**Do not serve a live backend this way.** Without a login in front of it, anyone on the network could control the house. The live application reaches a tablet through the cluster deployment behind the identity provider, described in [deployment.md](deployment.md).

**From the cluster:** open the dashboard's address and sign in, or pair the device. It shows live data, and what you tap really switches.

## What the dashboard tells you

An iPad has no console, so the dashboard reports on itself. A paired device has no tabs in its settings: Diagnostics, Measured on this device and About are further down the same page. Unlock it first; a locked tablet does not open the settings.

- **A red bar at the top** means a script error. It shows the message and the file, and × closes it. On a blank page this is the first thing to look for.
- **Settings (gear), Maintenance, Diagnostics** lists the browser, the screen size, the layout in use, and a pass or fail per browser feature the dashboard needs.
- **Settings, Maintenance, Measured on this device** shows how fast it is, beside the budgets below: opening, the answer to a tap, switching, and coming back after a break. Also since when the page is open without a reload, and how often it was opened in 7 days, with how many of those for a new version. Only times and counts, kept on the device. The taps, switching and breaks start again with each reload.
- **Settings, Maintenance, About** shows the version and the commit. Compare the commit with the repository to be sure the device runs what you think it runs.

## Checklist

Do this in portrait and landscape, in the light and the dark theme, in English and Dutch. Do it on the tablet and the phone themselves: a desktop browser or an emulator never counts as a pass.

**A paired device shows the household's layout and cannot change it**: it has no edit buttons, and its lock, PINs and rights are set on a phone (Settings, Household, Devices, Lock and rights). To test moving things on the tablet itself, open the dashboard's address with `/auth/login` behind it in the tablet's browser and sign in as a person. Signing out afterwards leaves the pairing, the PINs and the rights as they were. Do not remove the tablet for this: that clears its PINs and rights.

| Screen | Check |
|---|---|
| Home | Opens on the ground floor. The floor plan is sharp and every room can be tapped. No sideways scrolling. The top bar fits. |
| Room sheet | Opens and closes. The temperature slider follows the finger for AC and heating. Lights and switches toggle on the first tap. A lamp that can dim has a slider: it follows the finger, and the lamp ends where it was let go. |
| Music | Play, pause, previous and next answer at once. The volume follows the finger; each speaker of a playing group has its own. Minus and plus change it by one, also when tapped quickly, and never zoom the page. Stopping one speaker leaves the others playing. |
| Scenes and scripts | A chosen one asks for a second tap, on a tablet for the household PIN, and starts once. |
| Weather | Home and Energy show the temperature and the weather in words, as Home Assistant does. |
| Pull to close | Pull a sheet down by its handle: it follows the finger, closes when let go far enough or with a flick, and springs back after a short slow pull. In a sheet scrolled down, pulling scrolls first. The setup and the PIN pad cannot be pulled away. |
| Energy | Illustration and callouts do not overlap. Charts are sharp. The dots on the energy lines keep moving, and scrolling stays smooth while they do. The costs card switches between today, this month and this year, and keeps the choice after a reload. |
| Network | The map is readable without zooming. All, UniFi and Zigbee switch at once. |
| Settings | Opens from the gear, on the tab This device; Household and Maintenance are one tap away and the tabs stay in view while scrolling. A paired device has one page without tabs. Selects and text fields do not zoom the page. All diagnostics pass. |
| Editing | Signed in as a person, on the tablet too (see above the table). Add a floor, move a room, reorder a card. Everything works with taps, nothing needs dragging. Then by dragging: a card to another column, a room and a terrace on the floor, the house and a garden on the energy screen. The page does not scroll along, the piece lands where it was let go, and it is still there after a reload. Link an added garden to its area: it opens that room, and the room is gone from its old floor. Link the garden on the energy screen to that room too: a tap opens it, and closing it leaves you on the energy screen. |
| Child lock | Lock now. Controls that are blocked are dimmed with a small lock, answer with "Locked" and nothing switches; looking around still works. Hold for 3 seconds unlocks; letting go early does not. A wrong PIN is refused and the dots turn red. It locks again by itself after the set time. The PIN of a paired device has 6 digits and is asked twice when it is set on the phone. The PIN of any other device has 4, is set on that device, is readable while it is typed and is saved by its button. |
| Phone | No floor plan, illustration or map; lists instead. The navigation sits at the bottom. On its side nothing is behind the camera cut-out. |
| Endurance | Leave it open for an hour. It still responds and has not drifted. |
| Sign-in | Sign in with OIDC. Close Safari, reopen: still signed in within the session time. |
| Pairing | Pair the tablet. Close Safari, restart the tablet: still paired. Again after more than 7 days in use. Leave it switched off for more than 3 days: it asks to pair again and shows no household data. Remove it under Settings on a phone: the tablet is out at once, including the live view. That also clears its PINs and rights, so do this one last and note them first. |
| Live updates | Switch a light by hand or in Home Assistant: the dashboard follows within seconds. Lock and wake the tablet, switch Wi-Fi off and on: the live view recovers without a reload. |
| New release | Leave the tablet open while a release goes live: within about three minutes without a touch it shows the new version (Settings, About), on the screen it was on. |
| Floor plan | Every room responds to the first tap; no tap lands on a neighbour. Pinch and scroll do not move the page sideways. |
| Sheets and scrolling | Long sheets scroll inside; the page behind does not. Pull to close as above. |
| Themes | Light, Dark and Automatic in the settings; the choice survives a reload and a Safari restart. Floor plan labels, error bar, dialogs and settings are readable in both themes. |
| Performance | Over the hour, Safari never reloads the tab by itself (a new release reloads it once) and taps answer without delay: "Open without a reload" and the marks beside it under Measured on this device. |
| Automatic theme | In live mode, Automatic follows Home Assistant's sun: it turns dark when the sun sets and light when it rises, without a reload. With the sun entity unavailable it stays light. A chosen Light or Dark is never changed by the sun. |
| Theme readability | In both themes: charts, the network map, person pictures, overlays, dialogs, warnings and disabled controls stay readable. |
| Live screens | Energy and the network show the house's real values; parts Home Assistant does not have are left out, never shown as 0, NaN or a dash where a value belongs. |
| People | Each person shows their zone and, where Home Assistant has one, their picture; no coordinates or addresses anywhere. |
| Phone | Compact layout, navigation, room sheets, settings and configuration editing, theme and language switching, live updates and touch response. |

A failure is anything that needs a second tap, anything cut off or overlapping, text below roughly 13 px, a red bar, or a failed diagnostic.

## A first session, in this order

The full checklist is above; this order finds the most in about 30 minutes. Note what fails and carry on.

1. **Tablet, paired, 10 minutes.** Unlock it and open the settings: every diagnostic passes, and About shows the expected version. Enter the household PIN: the Week card and the Network tab open, and close by themselves after 5 minutes without use. Walk through Home, a room with an AC, Energy and Network in both orientations, once in the dark theme. Switch the period on the costs card and a few lights. Lock it, try a wrong PIN, unlock. Close Safari and restart the tablet: still paired. No household PIN yet? Set it on the phone first.
2. **Tablet, signed in as a person, 5 minutes.** Sign in as described above the checklist. Drag a card, a room and the house to another place, reload to see that they stayed, and put them back. Sign out and open the dashboard again: it is the paired device as before, with its PINs and rights.
3. **Phone, 10 minutes.** Sign in, the same four screens, one setting changed, close and reopen the browser: still signed in. Switch a lamp by hand: the dashboard follows within seconds, also after Wi-Fi off and on. Sign out, then press the browser's back button: the sign-in page shows, and nothing of the house. Sign in again.
4. **Overnight.** Leave the tablet on for 24 hours, screen on (see "A screen that stays on"): no reload by itself except for a new release, the live view still follows. Then look at Measured on this device: open since the evening before, or since a new version.

Commands are on in production since 2026-12-24 (the owner's go, tested from a computer), so a tap on the tablet or the phone is a real one.

## Performance budgets

Measured on the devices themselves, live mode, signed in, over the LAN. A budget missed is a failure to report, not to round away. Read them under Settings, Maintenance, Measured on this device, after at least 20 taps and a few switched lights; memory is the exception, Safari does not tell a page how much it uses. A change made by hand or in Home Assistant is timed by eye: the two clocks differ.

| Measure | Tablet (Safari 15) | Phone |
|---|---|---|
| First screen usable after opening (warm cache) | 3 s | 2 s |
| First screen usable after a Safari restart (cold cache) | 6 s | 4 s |
| A tap answers visibly (sheet opens, tab switches) | 200 ms | 100 ms |
| A state change in Home Assistant shown | 2 s | 2 s |
| Back to live after Wi-Fi off and on, or a wake from sleep | 15 s | 15 s |
| Page memory after an hour (Safari, Develop menu or a reload never happening by itself) | under 150 MB, no growth after the first 10 minutes | under 150 MB, no growth after the first 10 minutes |
| Endurance | 24 hours, screen on: no reload by itself except for a new release, no frozen live view | 1 hour |

## A screen that stays on

- The screen has to stay on: the dashboard does not keep it awake, and a device that sleeps pauses the page. On an iPad: Settings, Display & Brightness, Auto-Lock, Never, with the charger connected and Low Power Mode off.
- A paired device has its lock from the start. On another device, switch on the child lock in Settings; it belongs to that device only.
- The lock keeps small hands off the controls. It does not stop a child from leaving the dashboard. For that, use the device's own app pinning: on an iPad, Guided Access (Settings, Accessibility), started with a triple click of the home button.
- If the PIN of a paired device is lost, a signed-in person sets a new one on a phone (Settings, Household, Devices, Lock and rights). On any other device, clear the website data for the dashboard in the browser settings; without sign-in (the plain demo) that also removes the configuration stored in that browser, so export it first when you can.

## Record the result

Note the device, the system version, the commit from Settings, About, whether it was a real device or an emulator, and what failed, in the test report in [testing.md](testing.md). Do not add screenshots that show names you typed.

One row per check, never a single overall pass: a check counts as verified only on the real device, and a failure or limitation is written down as found.

| Date | Device and system | Commit | Check (row of the checklist or budget) | Result: pass, fail or limited | Notes |
|---|---|---|---|---|---|
| 2026-12-28 to 29 | The tablet, a real device, Safari 15.6.8 | v0.29.0 (`92735bf`) | Endurance, 24 hours: live view | Pass | Still live after 24 hours, reported by the owner. The backend did not restart, lost no connection and logged no error |
| 2026-12-28 to 29 | Same | Same | Endurance, 24 hours: speed | Pass | As fast as at the start, by feel; the budgets were not measured |
| 2026-12-28 to 29 | Same | Same | Screen stays on | Pass | With the settings under "A screen that stays on" |
| 2026-12-28 to 29 | Same | Same | Endurance, 24 hours: no reload by itself | Limited | None noticed, but nobody watched it all the time and neither the page nor the server records a reload |
