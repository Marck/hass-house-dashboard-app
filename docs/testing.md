# Testing

## Run

```bash
scripts/verify.sh
```

Runs in a container, the same way CI does. CI runs on every pull request and on manual dispatch.

| Step | Command | What it checks |
|---|---|---|
| JavaScript lint | `npm run lint:js` | ESLint, ES2021 syntax ceiling, browser APIs against Safari 15 |
| CSS lint | `npm run lint:css` | Stylelint, CSS features against Safari 15 |
| Unit tests | `npm test` | See below |
| Privacy | `npm run privacy` | No addresses, credentials, private host names or em dashes in any file |

## Unit tests

The views are string renderers, so the tests render the whole UI in Node.

| File | Covers |
|---|---|
| `i18n.test.js` | English and Dutch have the same keys and placeholders; no German left; every screen, sheet, menu and edit mode renders in both languages and all four layouts with no missing key, no broken value and no inline style |
| `measure.test.js` | What a device measures of itself: the budgets, too few taps for a verdict, a switched device's answer and nothing else, a break counted from waking up, reloads and new versions over weeks, a damaged storage, what the settings show |
| `costs.test.js` | The costs of today, this month and this year: per item automatic, a sensor, a helper or a typed price, which of them each picker offers, a sensor that counts one period only, a meter that began later, a credit for what was fed back, the fixed costs per day of the period, no total while a part is unknown, when the card shows, what the settings accept |
| `config.test.js` | Defaults; malformed or hostile input always becomes a valid configuration; every edit operation; a floor is removed only when empty; export and import round trip; the "Attic" acceptance scenario |
| `model.test.js` | Theme resolver; entities through areas and devices; inclusion, exclusion and missing references; heating target control; network views and the shared coordinator; EV statistics and unit conversion |
| `layout.test.js` | The generated floor plan and the network map never overlap, including 200 random floors |
| `render.test.js` | No artwork on phones; button positions; "not configured is hidden, missing is an error"; card editing; network sources; typed names are escaped; every action the views emit has a handler |
| `home-layout.test.js` | The home screen per layout: which cards sit beside the floor plan, moving cards within a column, chips and people that wrap, the phone's title and one line of facts, one theme choice everywhere |
| `dimming.test.js` | Which lamps can dim, one command per slider within 1 to 100, the picked value stays until it is answered, only the newest value of a slider is sent, no slider inside a button |
| `scenes.test.js` | A scene or script reaches the browser without when it last ran, is a button only once a person chose it (one tap), and shows in its room; a running script waits for its end; which speakers a room plays, through their group or on their own |
| `review-high.test.js` | The design review's other high findings: the status before the artwork on Energy, no state word on a button, one data state (demo, live, offline since), exactly the blocked controls marked while locked, the setup's buttons |
| `start.test.js` | What an opening screen shows: the house, the demo only when the server is one, the sign-in, or that it tries again; the weather in words; the energy tiles; every control that is drawn does something, and a live screen has no word of the demo |
| `contrast.test.js` | WCAG AA contrast of text pairs and icons in both themes, and with increased contrast |
| `lock.test.js` | Child lock: what each level blocks, unknown actions are blocked, every action the app emits is classified, PIN handling, the locked top bar, the lock is not in the exported configuration; diagnostics; build information |

For checks on a real device, see [device-testing.md](device-testing.md).

## Music with several speakers, 2026-11-16

`scripts/verify.sh`: lint clean, 75 of 75 tests pass, privacy check passes.

Mock only, on synthetic speakers. Covered by unit tests: a playing group stands for its members unless a member plays something else; several active targets get tabs or, when chosen in the settings, a list, never both; stopping or grouping one target changes no other player (checked for every speaker and group); only supported controls are rendered; temporary groups accept only speakers with the grouping capability and never touch a permanent group; rooms come from the existing room configuration; the settings survive export and import; the child lock allows looking and blocks control.

Checked in a browser at 1440x1000, 1024x768 dark and 390x844, in English and Dutch: switching tabs, stopping a speaker and a group, the card falling back to one speaker, making and dissolving a temporary group, group volume, the room status on the floor plan, and the settings (rename, unmanage, group members, preferred speaker, hidden artist). No horizontal overflow, no control under 40 px.

Not tested: real speakers, Home Assistant, the tablet and phone. Three facts about Home Assistant that shape the feature were read in its source and are recorded in plan section 2.12; none was tried against a running instance.

## Shared screen readiness, 2026-11-16

`scripts/verify.sh`: lint clean, 60 of 60 tests pass, privacy check passes.

Checked by hand in the desktop app's built-in browser at 1024 x 768, served by `scripts/serve.py`:

| Check | Result |
|---|---|
| Settings opens from the gear; About shows version, commit, "with changes on top" and the build date | Pass |
| Diagnostics: ten checks, all pass in this browser | Pass |
| Lock now: back to Home, only the lock in the top bar, a light does not toggle, the settings address is refused | Pass |
| Hold: released after 1.2 seconds stays locked, held for 3 seconds unlocks | Pass |
| PIN: two digits refused when setting, the digits are not in storage, a wrong PIN is refused, the right one unlocks | Pass |
| Automatic lock after the 1 minute setting | Pass |
| A thrown script error appears as a red bar | Pass |
| The test server sends `Cache-Control: no-store` and live build information | Pass |

Hold was tested with synthetic pointer events, not with a finger on glass.

## Safari 15's engine, 2026-12-25

WebKit 15.0 (Playwright 1.15.2's Linux image, in a container), which is the engine of Safari 15.0, not iPadOS itself: no finger on glass, no Safari menus, other fonts.

| Check | Result |
|---|---|
| Home, Energy, Network, a room and the settings at 1024 x 768, 768 x 1024 and 390 x 844, light and dark, both languages, demo and a made-up live house | Every screen loads, no script error, nothing wider than the screen |
| The dashboard's own diagnostics | All 10 pass |
| Every control pressed at 1024 x 768 and 390 x 844 (made-up house) | No script error; none dead |
| Temperature and brightness sliders dragged | They follow, and send one command on letting go |
| The start page, the identity provider's sign-in page | Both render |
| Home Assistant 2026.12.3's own sign-in page | Renders; a test user signs in and comes back |
| Focus ring | Found and fixed: it showed around a sheet's close button after a touch, because Safari knows `:focus-visible` only since 15.4 |
| Messages in the console | One, harmless: a redraw clears a card's position before setting it again, and this engine reports that as a refused stylesheet. No element misses its style |

Again for v0.32.0, 2026-12-30, with what is new since: every screen and the settings at 1024 x 768, 768 x 1024 and 390 x 844, demo and a made-up live house. No script error, nothing wider than the screen, all 10 diagnostics pass. Night use, today's costs with feed-in and fixed costs, a wrong amount refused, and what the device measures (opening, taps, switching, a stopped server) all work.

To run it again: start the image `mcr.microsoft.com/playwright:v1.15.2-focal`, install Playwright 1.15.2 from npm in it, and open the demo with its `webkit`.

## The speaker of a favourite, 2027-01-01

For v0.44.0. The real backend with a made-up house with two speakers and a group, in Safari 15's engine. Without a choice a favourite plays on the speaker the card shows. With the kitchen chosen, the one command that leaves is for the kitchen, and the card goes to that speaker once it plays. The choice is kept after a reload, per device, and works on a paired device. Not checked: real speakers.

## The sound of the doorbell, 2027-01-01

For v0.43.0. The real backend with a made-up house that has a doorbell with two events and a camera, in Safari 15's engine, with a stand-in for the sound that, like a tablet, starts only after a touch.

| Checked | Result |
|---|---|
| Another event chosen than the doorbell's own | Nothing rings, and the settings say that another one is the doorbell |
| A paired device that may not see the camera | No ring |
| A paired device that may | The door with its picture. No sound before the first touch; after it ding dong at once and again after 4 seconds, and quiet when the door is closed |
| The sound turned off, and a phone | The door, and quiet. Turned on, it sounds at once |

On a real tablet the door and the sound came too. The door closes by itself after a minute.

## The top of the page after a reload, 2027-01-01

For v0.42.1. On a tablet with Safari 15 the top 512 pixels could stay empty after a reload, in 8 of 10 reloads, until somebody scrolled. It does not show in the Safari 15 engine on a computer, so a real tablet confirmed the fix: ten reloads without a touch for 3 seconds each, none with an empty top.

Measured in that engine: before, the page was exactly as high as the screen until the house's data came; now it is higher from its first paint.

## Covers of songs, 2027-01-01

For v0.42.0. The real backend with a made-up house that plays music, opened in Safari 15's engine (1024 and 390 px wide, as a person and as a paired device) and in current Chrome.

| Check | Result |
|---|---|
| The cover in the place of the icon, as large and as round, also the small one in a room | Pass |
| The next song | Its cover comes with the title |
| A song without a cover, or one that does not come | The speaker icon. One that did not come is asked for again after a minute |
| Requests to anything but the dashboard itself | None |

The server's side, which player's cover goes to whom, and what is kept: `tests/backend/cover.test.js`. A cover larger than 2 MB shows the icon.

## Readable and usable for everybody, 2027-01-01

For v0.41.0. A program went through every screen and sheet it could reach, in Chrome, and measured each of them: the contrast of every text with what is behind it, and the names and roles in the browser's own accessibility tree. Icons were measured on the main screens and in the rooms.

| Check | Result |
|---|---|
| 763 states: demo, a made-up live house and a paired device, light and dark, Dutch and English, at 390 and 1180 px | Before: muted text on a tinted card 4.3:1, lamps on a locked device 2.3:1, white icons on orange and teal 2.5 to 2.7:1. After: every text at least 4.5:1, every icon 3:1, except for controls that cannot be used now |
| Names | Every control, picture and dialog has one; no name that points nowhere, no double id. Buttons that shared their name with another one now say what they belong to |
| By keyboard: the home screen, four sheets, the doorbell | Every stop shows where the focus is; a sheet keeps it inside, Escape closes it, and it goes back to where it was. The doorbell did not give it back: repaired |
| "Increase contrast" on | Muted text 7:1, lines and switches 3:1, in both themes |
| Every screen at 320 px with the largest text | Nothing sticks out or is cut off |
| What the Safari 15.0 engine itself tells a screen reader: home, a room, energy, network, settings | 95 controls, each with a name, and with its state where it has one (on, 47%). One list was empty, because nobody was shown in it: no longer there then |
| "Increase Contrast" of the iPad itself, in Safari 26 on a simulated one | Followed at once, without loading the page again |

Two sensors with the same name in Home Assistant still have the same name in the settings of a room. Not checked: VoiceOver itself, on a real device.

## Costs as bars, and lamps on the floor plan, 2027-01-01

For v0.40.0, against a made-up live house with statistics per day and month that begin halfway last year.

| Check | Result |
|---|---|
| The bars of the three spans, at five sizes, light and dark, in Chrome | Nothing sticks out. A tap chooses a bar and the arrows step through them; a month that was not counted from its start has no bar |
| A lamp: hung, dragged, dragged far outside its room, moved with the buttons, then switched on the plan | Stays inside its room; one command per tap. On a locked device it is dimmed, and a tap sends nothing |
| The same by touch in the Safari 15.0 engine | Works, no script errors |
| A lamp dragged by touch, in Chrome at 1180 and 390 px | Follows the finger; the page does not scroll along |
| The floor editor at 320 px with the largest text | Nothing sticks out, every button at least 44 px |
| Every screen at 320 px, and at 390 px with the largest text | Nothing sticks out. Two tabs of the settings and one title were cut off by 2 to 6 px with the largest text, repaired in v0.41.0 |

A lamp close to another lamp or to its room's own button gets a smaller target than 44 px, and never less than 24 px: otherwise they would cover each other.

Not checked: dragging with a finger on a real tablet.

## Earlier settings, and when something is away, 2027-01-01

For v0.39.0, against a made-up live house. Between the browser and the server stood a door that could be shut, answer 503 as an ingress with nobody behind it, or stay silent.

| Check | Result |
|---|---|
| A setting changed, put back, and that taken back too, in Chrome | Works; asks for a second tap; a reset is kept at once, also shortly after another change |
| The server gone while the page loads again: as a person and as a paired device, in Chrome and the Safari 15.0 engine | The dashboard's own page within a second, after 15 seconds when there is no answer at all. Back by itself within 5 seconds after the server |
| An ingress that answers 503 | The same page; trying again by hand stays there |
| Home Assistant gone, then a page opened | Home and Energy show the same as live, with "Offline since"; live again 4 seconds after Home Assistant. A page that was open says it within a minute |
| Loading the dashboard with and without the service worker, in the Safari 15.0 engine | No slower: about half a second both ways |
| The server stopped and the page loaded again, in Safari 26 on a simulated iPad | The dashboard's own page; back by itself after the server was |

Not checked: a real tablet that loads the page again during an outage.

## Timers, the air in a room, rights per room and larger text, 2027-01-01

For v0.38.0, against a made-up live house, with a clock in the browser that can jump ahead.

| Check | Result |
|---|---|
| Two timers, with and without a name, in Chrome | Count down in place, survive a reload, and say it over the whole screen with a sound for a minute. Somebody at the door goes first, then the timer is back. A finished timer wakes the night screen |
| The day of a room, as a person and as a paired device | Lines with a gap where nothing was measured. The paired device gets no CO2 line without the household view |
| A device limited to rooms, sent commands by hand | Refused outside its rooms, for what has no room, and for "everything off"; several lights at once switch only its own, and it says so |
| The Safari 15.0 engine: a timer from start to end, the day of a room, the largest text, and 115 screens and buttons | Works, no script errors |
| Every screen at 320 px, and at 390 and 820 px with the largest text | Nothing sticks out at the normal size. At the largest, one button text is 4 px wider than its button on a phone |

Not checked: the sound on a real tablet or phone.

## Leaving, undo, the doorbell, favourites and helpers, 2027-01-01

For v0.37.0, against a made-up live house with a doorbell, a camera beside it, on/off helpers and speakers that take an address.

| Check | Result |
|---|---|
| Used like a person does, in Chrome: choose a helper and switch it, add a favourite and play it, turn off what is ticked, undo | Each sends the command it should, undo with the brightness and mode of before. Fixed on the way: the button sent nothing in a live house, and a paired device showed a newly chosen helper only after the next change |
| Somebody rings, on a phone upright and lying, a tablet, and a paired device that may not see the camera | The door is there within a second, over everything, with its picture and the close button in view; the paired device shows nothing |
| Every screen, sheet and menu at 320 px, as a person, in the demo and as a paired device | Nothing sticks out or is cut off |
| The Safari 15.0 engine: the same steps, and 160 screens and buttons | Works, no script errors. Fixed: this engine refuses to remove an inline style and keeps the old one, so it is emptied instead |

Not checked: a real doorbell and a real radio station.

## Weather, appliances, solar to spare, parcels and the night screen, 2026-12-31

For v0.36.0, in Chrome with a made-up live house: a forecast with a shower tonight, a dryer that runs, a washing machine that is done, solar power that goes back to the grid, parcels of two carriers.

| Check | Result |
|---|---|
| The cards at 320, 390, 820, 1180 and 1366 px, light and dark, Dutch and English | Nothing sticks out. Changed after the first look: the coming days were a long list and are now as compact as the hours; an upright tablet had holes between cards of different heights |
| A clock that runs fast, on a paired device: 9 minutes and more than 10 without a touch at 22:30 | Light, then dark. Behind it nothing is drawn and nothing can be reached. A tap where a button is wakes the dashboard and does nothing else; so does a key |
| The page reloads itself at night | It stays dark, also while it starts |
| 06:51 and just after 07:00; a whole day; somebody's own phone; switched off; "always" | Dark, then light by itself; never dark by day; never dark without asking; never; also by day |
| What a paired device gets | The forecast. Not the list of helpers (refused), nor a helper that is not an appliance, nor the sensor of a single parcel |

In Home Assistant's source (2026.12.3) a forecast subscription needs no administrator; the live instance accepted one. Not checked: Safari, and the real forecast, appliances and parcels on the screen.

## Attention, start screen and waste, 2026-12-31

For v0.35.0, in Chrome with a made-up live house: a valve alarm, a door open for an hour and a half, an empty battery, a phone's empty battery, smoke, and 14 devices that do not answer.

| Check | Result |
|---|---|
| The card on a phone (320 and 390 px), a tablet upright and on its side, a computer; light and dark, Dutch and English | One line per thing, the most urgent first; the phone's battery is not there; 14 silent devices are one line until tapped. Nothing sticks out, on any of 115 screens and sheets at 320 px |
| A clock that runs fast: 9.5 minutes and more than 10 without a touch | A paired device with a room open stays, then goes back to its start screen and closes the room. Switched off it stays, and so does a phone |
| Waste | Tomorrow's two collections on the evening card, on a paired device too. Found on the way: the demo's entry was cleared after the real answer had come; fixed and tested |

Not checked: a real Home Assistant with these situations, and Safari.

## Narrow phones, iPhone and iPad, 2026-12-31

For v0.34.5. A script opened every screen, sheet, menu and editor in Chrome and measured what sticks out or is cut off; then every screen was looked at in Safari of iOS 26.3 on a simulated iPhone and iPad.

| Check | Result |
|---|---|
| 320 and 375 px wide, demo and a made-up live house, signed in and as a paired device, Dutch and English | Nothing wider than the screen. Before: rows in the editors, buttons side by side and long words stuck out at 320 px |
| iPhone and iPad, upright; a phone on its side in Chrome (844 x 390) | Every screen shown and used by touch. Changed: dropdowns were lower than the fields next to them, a room in the editor was hard to read, two buttons said Done in one screen, a moved item left the view |
| Start in dark | The first frame has the theme that was drawn last; before, it could be the other one for a moment |
| Added to the home screen | The dashboard's own icon and name |

The iPad was not looked at on its side, and Safari 15 not at all, this time.

## Missing and odd data, 2026-12-31

For v0.34.5, after a paired device without a date had stopped the Household tab of the settings. A script changed the answers of a made-up live house one value at a time (left out, empty, another type, far too large, damaged) and drew every screen, sheet and editor that shows them.

| Check | Result |
|---|---|
| About 15,600 changed answers: states, areas and devices, settings, energy, network, calendars, lock | Nothing Home Assistant can send stops a screen or shows up as "undefined". A wrong type that only the dashboard's own server could send stays within its own card. Before: an entity without a state froze the whole dashboard |
| A house with nothing in it, with every entity unavailable, without energy, without a network map | Every screen is there; no empty cards; unavailable is never "off" or "closed" |
| Each of the 12 questions the page asks: no answer, an error, not JSON, cut off, or something else | The page starts, or says what it waits for, and asks again; seconds after the answer is back it is complete |
| Odd messages, odd rows and a failing first load from a fake Home Assistant | The server goes on and keeps its connection; the first load is tried again after 30 seconds |
| A person's picture that does not come | The icon, and asked for again after a minute. Before: a red bar over the top buttons until the page was loaded again. The bar for script errors now has a button to close it |
| A damaged or unreadable settings, lock, device or session file | Settings and locks stop the start and stay as they are; a damaged list of devices or sessions means pairing and signing in again |
| Each repair undone in a copy | A test fails every time |

## Phase 1 test report, 2026-11-15

`scripts/verify.sh`: lint clean, 46 of 46 tests pass, privacy check passes.

Checked by hand in the desktop app's built-in browser (Chromium), with emulated viewports:

| Viewport | Theme, language | Checked | Result |
|---|---|---|---|
| 1440 x 1000 | Light, Dutch | All screens, room sheet, room settings, data sources, EV card, three network views, floors and rooms editor, card editing | Pass |
| 1024 x 768 | Dark, Dutch | Home, floor plan, editor | Pass |
| 768 x 1024 | Light, Dutch and English | Home, top bar, add a floor named "Attic" with a room linked to an area, reload, move a room between floors, card reorder, remove, restore and reset, network with one source and with none, export and import, keyboard focus trap and Escape | Pass, after fixing a top bar overflow found here |
| 390 x 844 | Light, Dutch | Home, network, room settings; no artwork rendered, no sideways scroll | Pass |

The home layouts of v0.19.0 were measured with a script in Chrome, in 82 cases: 360, 375, 430, 768, 812 x 375, 900, 1024 and 1440 px, Dutch and English, unlocked, locked and in edit mode. No sideways scroll, no text cut off, no target under 44 px in the areas that changed, no room pin over another room's text. v0.20.0 was measured the same way in 200 cases, with Energy, Network and every setup step added: no pill cut off, and the setup's buttons at the same place in every step. v0.21.0 was measured in 265 cases, with the filter menu, room settings, the three settings tabs, the editors and the PIN pad added: nothing cut off or outside the screen, no target under 44 px, no overlapping buttons. A second script clicked through the PIN, plan editor, layout reset, network filter and settings tabs. After the change that stops showing state by colour alone, the same cases were measured again, and the main screens were checked without colour.

v0.21.2 was looked at in Safari 26 on a simulated tablet with demo data: home, a room, energy, network and settings, portrait and landscape, light and dark. Pulling a sheet closed, dragging a temperature, and the child lock's three-second hold work by touch, and Diagnostics passes every check. Not covered there: older Safari versions, live data, the PIN pad, a phone.

No console or Content-Security-Policy errors in any of these.

## Not tested

- A real tablet or phone. Everything above is an emulated viewport on a desktop. (Since then: 24 hours on the real tablet, see the results in [device-testing.md](device-testing.md).)
- Safari on iPadOS 15 itself, except the 24 hours above (Safari 15.6.8). Lint rules enforce compatibility; its engine was run on Linux twice (see "Safari 15's engine, 2026-12-25").
- Touch input, and a screen reader.
- Performance on old hardware.

These belong to the device checks in the plan and need the hardware.

## Read-only integration acceptance

Status 2026-11-23. "Mocked" is the automated suite against the fake Home Assistant; "real" is the live instance, read-only. There is no separate development instance, so a real check reads the house.

| Case | Mocked | Real instance |
|---|---|---|
| Authentication failure | Tested: a refused token is reported, retried after 5 minutes, never logged | Not tested |
| Missing or unavailable entities | Tested: shown as unavailable; a configured entity that does not exist is reported | Not tested |
| WebSocket disconnect and reconnect | Tested: reconnect with backoff, registry and every state sent again | Seen once in the preview's log (lost, then connected); the resync itself not observed |
| Registry changes | Tested: a registry event reloads the registry once per burst and sends every state again; a renamed area appeared in a browser without a reload (2026-11-23) | Not tested |
| Stale configuration writes | Tested: a save based on an older revision is refused with the current state | Reported: browser check against the real backend (progress log, 2026-11-18 to 22) |
| Session revocation | Tested: a removed device is refused at once, and its open live stream ends (#35) | In production: within 5 seconds the open page of a removed device stood at the sign-in page, with nothing kept and every route refused (2027-01-01) |
| Updates while typing | Tested: background renders wait while a field or select has the focus, at most 5 minutes after the last typing; no loader renders directly (`pull.test.js`). Browser, fake Home Assistant changing every 300 ms, 375, 768 and 1024 wide: typed text and a focused select kept, replaced again after blur | Not tested |
| Background updates in place | Tested: a live change updates the changed node and keeps every other one, the focused field keeps its text and open picker, a field without the focus shows the markup, a different control is replaced, only the two background paths patch (`morph.test.js`). Browser, fake Home Assistant: an open room sheet and its tile stay the same nodes while the light changes, at 375, 768 and desktop width | Not tested |
| Taps not undone | Tested: a live update or another device's configuration keeps an open menu and an armed second tap (`pull.test.js`); renders wait while a button is held and until the click after a release (`pull.test.js`); a configuration check that answers after this browser's save never brings the old one back (`sync.test.js`). Browser, fake Home Assistant, 375 wide: theme menu stays open and Dark sticks, an armed reset stays armed; all 34 Settings controls keep their state | Not tested |
| Motion now and recently | Tested: a held occupancy sensor does not say "motion now" while the room's motion sensor is off, in either entity order; a room with only occupancy or presence still shows it; "recently" ends 10 minutes after the movement without another event (`live.test.js`). Checked against the recorder history of the reported case (read-only) | Not tested |
| No doors without sensors | Tested: without door sensors no door chip, phrase, legend entry or glyph, every layout and language; with one the open door still shows; live room icons from the area name, never a door (`live.test.js`). Browser, fake Home Assistant: "All quiet.", no chip | Not tested |
| Start floor | Tested: the ground floor by its level in Home Assistant, not a cellar, not a floor with only rooms outside, not a floor made by hand with the demo's id; without levels the first floor with a room indoors; Home Assistant without areas gives one empty floor (`live.test.js`). Browser, fake Home Assistant: a person on a phone and a computer, and a paired tablet, also after a reload | Not tested |
| Grouped by device | Tested: a device with several entities in a section gets one heading and short tile names, loose entities first, a device with one entity gets none, every layout and language (`live.test.js`); the backend sends device names, the user's first, only for devices with an entity sent (`ha.test.js`) | Not tested |
| Identity check (step 10) | Against a fake provider that rotates refresh tokens as authentik does: kept while in the group, ended when removed from it or when the refresh is refused, kept while the provider is down, sign-in refused without a refresh token, the token never stored as it is, rotated tokens kept, counts only on the log; sign out everywhere ends every session of that person and is refused cross-site (`auth.test.js`) | Not tested |
| Cameras | Snapshots only from Home Assistant's own address with the token, off is off, any other answer no image, shared and cached per camera and size, fixed widths; a camera's state without its picture URL or token; lock sensors private; cameras, alarm panels and locks private until exempted, people and phones never; the route refuses unknown and hidden cameras, a tablet until exempted, and a tablet cannot exempt (`camera.test.js`, `authorization.test.js`); the room tile, "camera off", the two-tap guest option and no error bar for a failed snapshot (`tests/unit/camera.test.js`, `boot.test.js`). The route gate and the exemption check were proven to fail when removed; checked in a browser against a fake camera that goes off | Not tested |
| Step 10 screens | A paired tablet shows no people, calendar week or network without its household window, and shows them with it; a person and the demo never see the gate; the PIN is offered only when set; the household PIN pad is allowed on a locked device while every tablet setting stays locked; six dots, digits never shown; a person sees rights, method, both PINs and never PIN material; everything disabled without a recent sign-in; the unlock PIN method needs a PIN; a new PIN is typed twice, two different ones save nothing; commands off, on and stopped; a tablet sees no tablet settings; "enabled for commands" for switches only with a second tap (`tablet.test.js`). The gate was proven to fail when removed | Not tested |
| Step 10 authorization and commands | 50 refusal cases from the design, each with its exact reason and no service call; the permitted commands with exactly the validated keys reaching Home Assistant; outcomes (done with a matching context, unknown with another or none, failed); all lights off; watering off and on; limits (in flight, pending entity, per person across sessions); stop while a command is pending; one log line without ids or values; the lock, PINs, windows and private data as before (`commands.test.js`, `authorization.test.js`). The service caller is handed out once and is never a read command (`ha.test.js`). Key checks were proven to fail when broken (confirmation reuse, read-only, rate and in-flight limits) | Not tested |
| Step 10 controls | Tested: a live tap becomes exactly one command the backend knows, with only that command's keys; a tap for several devices (a room's lights, the lights outside, all air conditioning or heating off) is one command with only the devices that would change, never a read-only one, sent together and counted as one tap; a slow thermostat is done when it is as asked, holds up no other command, and the picked temperature stays on the screen meanwhile; what step 10 has no command for (watering, making speaker groups) is never sent; the volume of one speaker in a group is a command for that speaker only; an unreachable light is not sent; done or accepted says nothing, unknown and failed say so; every refusal has its own message; a confirmation keeps the id it was given (`command.test.js`); checked in a browser against a fake Home Assistant: commands off says so, a lamp changes only when its new state arrives, all lights off asks first and another tap cancels it; every control on the home and room screens reached the fake Home Assistant, and a new tablet was locked, held open, used and locked again (2026-12-24) | Partly: 12 real lamps, a thermostat, an air conditioner and a speaker group (pause, play, volume, next, previous) from a paired browser in production (2026-12-24 and 25); not on the tablet or phone itself |
| Guest tablet | A tablet through the backend's own routes: nothing of a camera, alarm panel, lock or what sits on their devices in the states, stream, registry or configuration, locked or unlocked; all of it once the household PIN opens the window, and gone after it closes; a camera made visible to guests brings only its own parts; what is not visible cannot be switched; commands limited to one lamp and one speaker refuse the rest, for a person too; an empty or malformed limit opens nothing (`guest-tablet.test.js`). Each rule was broken on purpose once and a test failed | Not tested |
| Session lifetime | Tested: a person session is renewed by use, ends after 7 days unused and 30 days after sign-in, survives a restart, is stored as a hash only (file mode 0600), and an unreadable file signs nobody in; a stream's check never uses up the cookie renewal, for persons and tablets (`auth.test.js`, `sessions.test.js`) | Not tested |
| Sign-in with a Home Assistant account | A stand-in for Home Assistant that answers as its source does (`hass-login.test.js`): the sign-in, PKCE, refused and reused codes, an account switched off, Home Assistant away, a proxy that answers with a page, one login of its own after a refusal, signing out there too, no token readable on disk or in the log | Home Assistant 2026.12.3, a throwaway one with made-up accounts (2026-12-25): the owner and an ordinary account sign in, also in a browser through its own page; a wrong password, made-up codes and a code of someone else are refused; an account switched off is signed out and may return once it is on again; signing out ends the sign-in there; stopping and starting Home Assistant signs nobody out. Not tested: two-step verification, any other version |
| Unauthorized requests | Tested: every API path without a session answers 401; a device cannot write the configuration or manage devices | Not tested |
| Several devices in sync | Tested: first sign-in moves the browser's configuration once, a device only reads, the next check brings another device's save, a stale save is refused and shown, saves go one at a time and the last wins (`sync.test.js`) | Reported: a fresh browser showed the stored configuration; not on the real devices |
| New release on an open screen | Tested: the build is read from the file the image build writes; another build reloads an unused screen, its own build, no answer, an error or a sign-in page does not; never while in use, unlocked or with an unsaved change; at most 3 reloads for one build (`update.test.js`). In Chrome, against the real backend with a fake Home Assistant: a release while the page is open | Not tested |

Commands exist in the code but are off unless `COMMANDS_ENABLED` is exactly `true`, and then only for the entities in `COMMANDS_ENTITIES`. Every check here runs against a fake Home Assistant, so none of them can switch anything.

## Device and theme acceptance

Status 2026-11-23. Nothing below has been run on a real device. Emulated viewports and lint rules do not count as device evidence.

| Area | Tablet, Safari 15 | Phone | Desktop |
|---|---|---|---|
| OIDC sign-in and cookie after a Safari restart | Opened after login once (2026-11-16, reported); persistence not tested | Not tested | Reported working in the browser |
| Pairing after a Safari restart and after 7 days in use; a wipe after 3 days switched off | Not tested | n/a | n/a |
| Live updates and reconnect | Not tested | Not tested | Fake Home Assistant only |
| Floor plan, touch, scrolling, sheets | Not tested | Not tested | Emulated viewports only |
| Memory and performance over an hour | Not tested | Not tested | Not tested |
| Light and dark on every screen | Not tested | Not tested | Emulated, mock data (2026-11-15); not with live data |

Theme facts:

- Contrast: WCAG AA for the text pairs of both themes is a unit test and passes.
- Manual choice: stored on the device; not yet checked on a device after a reload or a Safari restart.
- Automatic follows the sun state, as the plan defines it (2.5), not the system's light or dark setting. In live mode it follows Home Assistant's sun entity; anything but up or down keeps the light theme. Checked in a browser against the fake Home Assistant (dark while down, light after it rises, 2026-11-23); not on a device.
- The live frontend was not compared screen by screen with the mock design in the dark theme.

## Energy and climate (step 7), 2026-11-24

Mocked: Energy settings in both grid shapes and every battery power form, statistic ids outside the entity id format dropped, fixed parameters on every statistics read, a read whose parameters try to replace its type refused, a house without a battery, unknown parts that make totals unknown instead of 0, unit conversion (kW to W, unknown units not guessed), the screen in both languages and every layout with and without data (`energy.test.js`, `energy-live.test.js`).

Browser, against the fake Home Assistant: totals, balance, top consumers, gas and water shown; a power sensor chosen in the settings appears at once and after a reload; light and dark readable; no page errors. Not yet checked against the real instance or on a device.

Unavailable and odd states (2026-11-24): every entity kind gets each of Home Assistant's no-value states (`unavailable`, `unknown`) and values a broken integration can send (empty, `None`, `nan`, `inf`, `1e999`, `0x10`, text), with attributes missing, null or of the wrong type, every `hvac_action` and unknown media player states. No screen breaks, nothing reads as 0, NaN or Infinity (`live.test.js`, `energy-live.test.js`). A number that is not finite is printed as "-" everywhere.

Costs per day, month and year (v0.34.0, 2026-12-30). Mocked: see `costs.test.js` (also run in the time zones of Los Angeles and Auckland) and `energy.test.js` (the first day of a statistic, a new year, a refused question). In Chrome against a made-up live house, at 1024 and 390 px in Dutch and 768 and 320 px in English: automatic, sensors that count a day or a month, typed prices and fixed costs under each of the three periods, the totals worked out by hand; the choice is still there after a reload; nothing in the card is clipped. Against a real Home Assistant 2026.12.3 (read only): its change over this month and this year equals the sum of its months, within 0.3% (a little more for a price that had only just begun), and the first days are right. v0.33.0 reads settings saved by v0.34.0, but counts every sensor as today's: set a sensor that counts a month or a year back to automatic first. Since v0.34.1 also in Safari on an iPhone in the simulator (iOS 26), in Dutch: the three periods, typing a price with the keyboard, the total worked out by hand, and the page behind the settings is where it was after closing them. v0.34.2: every screen at 320 px in Chrome, in Dutch and English, has nothing sticking out or cut; from 360 px the tiles with the power of now stand side by side as before. v0.34.3: the turn of the year replayed minute by minute, at four timings, with the real backend and page code and a made-up Home Assistant that answers as its 2026.12.3 source does: every amount stands under its own day, month and year, and none is missing. At the real turn of the year (2027), on the real dashboard: the same. The old amounts stayed under the old day, month and year, and minutes after midnight the new ones stood under the new. Not tested: Safari 15, and a real tablet or phone.

Costs from a helper or typed (v0.33.0, 2026-12-30). Mocked: see `costs.test.js`; the backend sends a number helper only with a currency or a price as its unit (`ha.test.js`). In Chrome against a made-up live house, at 1024 and 390 px, in Dutch: all nine costs from helpers and all nine typed give the same total, which was also worked out by hand; a helper that changes shows within a second, one that is unavailable takes the total away; the choices are still there after a reload; no name is wider than its row. v0.32.0 reads settings saved by v0.33.0, but knows no prices: a typed price becomes automatic, a helper for a fixed cost is dropped, and a chosen price must be set back to automatic by hand (a helper is unavailable there, a price sensor counts as an amount). Not tested: Safari, and real helpers.

What a device measures (v0.32.0, 2026-12-30). Mocked: see `measure.test.js`. In Chrome against a made-up live house, at 1024 and 390 px: a light switched, the backend stopped for 5 seconds and started again, a reload; each showed up. With the browser slowed down 6 times, 2 of 29 taps took longer than the tablet's 200 ms, each the first of its kind. In Safari 15's engine: see above. Not tested: a real tablet or phone.

Night use and costs (v0.31.0, 2026-12-29). Mocked: the last night that is over (also during the night, just after it, over the end of a month, in five time zones), hours missing at the start or the end of it, an inverter that is off in the dark, a battery; the cost statistic chosen in the Energy settings or made by Home Assistant, several tariffs, one without a price, the older grid shape; a chosen sensor with either sign, unavailable or gone; two currencies; amounts with a comma or a point; fixed costs per day, month and year, also in a leap year; feed-in costs per returned kWh and as a fixed amount, with an unknown return; a configuration of before the costs (`energy.test.js`, `energy-live.test.js`, `costs.test.js`).

Browser, against the fake Home Assistant: the card with automatic sources, with chosen sensors and with fixed costs adds up; an amount that is no number is refused with a message; a sensor that becomes unavailable takes the total away and brings it back; another device shows the chosen sensors at once; a paired tablet sees the card without the way to the settings; no card without prices; 390, 768, 1024 and 1366 px wide, light and dark. Against a real Home Assistant 2026.12.3 (read only): its own cost sensors give the same day total as the daily helpers of the household, and its total for a night equals the sum of the hours. The gateway card was looked at in the same sizes.

## Network (step 8), 2026-11-25

Mocked: UniFi and ZHA with no source, one source, offline devices, missing sensors and odd values; the speedtest in every unit and missing; a privacy test on `/api/ha/network` (`tests/backend/network.test.js`, `tests/unit/network-live.test.js`). Real instance: the map builder and the speedtest reader run in the pod, counts only, no address in the output. Not tested: the screen on a device.

## Entity options, person pictures, people and the allowlist, 2026-11-26 to 2026-11-29

Mocked: read-only tiles without a control and every action refusing them; ignored entities not counted; picture paths, types, sizes, another host ignored, ETag, 304, and a removed device's 401; people shown and hidden; an unknown attribute dropped in every domain, and a check that the allowlist covers every attribute the frontend reads (`tests/unit/entity-options.test.js`, `tests/backend/avatar.test.js`, `tests/backend/ha.test.js`). Real instance: both pictures fetched by the deployed code; 1097 states through the allowlist with no address. Not tested: the screens on a device.

## Calendars, 2026-12-06

Mocked: the private marker, week bounds, event shaping (no notes, location or uid), only known and chosen ids fetched, at most 10, a GET with the token and a refused redirect against a real HTTP server, unavailable calendars, the 5-minute cache, the endpoint never returning a private title (`tests/backend/calendar.test.js`); configuration, colours, the Week card in every layout and language, escaped live titles, unchosen calendars hidden and week navigation limits (`tests/unit/calendar.test.js`). Demo checked in Chrome on tablet and phone sizes: choosing, colouring and paging. Not tested: the real iCloud calendar through CalDAV (the cluster was unreachable while building).

## Music (step 9), 2026-11-29

Mocked: speakers, a permanent group, a TV, an account player and a restored player; defaults, group kind, members from the configuration only, capabilities, a member shown once under its playing group, odd and unavailable states in every layout and language, every music control classified as a command, and no service call in the backend's command list (`tests/unit/music-live.test.js`). Real instance: 13 players, 3 groups (one restored), 5 managed by default. Not tested: the screen on a device; any command (step 10).

## Layout, 3D floor plan and configurable house, 2026-12-26

Mocked: the grid rules (snapping, no overlap, a largest floor), every part added, moved, named and removed and still there after a reload, damaged and older stored configurations, every place for every home card in every layout with no card lost, 250 plots put together at random without anything overlapping, outside the drawing or two labels in one place, and all of the plot from four sides (`tests/unit/arrange.test.js`). Mistakes put in on purpose (eleven in the last round) each failed a test.

Browser, demo data, Chrome: dragging and resizing with a mouse and by touch, a drop on something else refused, on the floor and on the plot, cards moved to every place and within a row; phone, landscape tablet and wide screen, light and dark. Not yet done on a real iPad.

Processor use of the energy screen while nothing happens (Chrome, 1180 x 820 at 2x, 6 seconds, renderer and GPU process together, percent of one core):

| Version | Use |
|---|---|
| v0.27, lines in the same drawing as the house | 42% |
| Lines in a layer of their own, moving on every frame | 31% |
| The same layer, moving in 14 steps per round (built) | 9% |
| No movement | 1% |

Measured again with the freely arranged plot, next to v0.27 on the same busy computer: v0.27 39%, the automatic layout 6%, a full plot with 18 parts 6%.
