// Entry point: the demo, or the live house when the backend says so (/api/info).
// It asks its own backend only; the page's Content-Security-Policy (connect-src 'self') enforces that.
import { createAsk, longer } from './ask.js';
import { attempt, failures } from './attempt.js';
import { weekStart, ymd } from './views/calendar.js';
import { mustWipe, afterUnauthorized, guardStream } from './guard.js';
import { createFixture, demoWeek } from './fixtures/synthetic.js';
import { createI18n, LANGS } from './i18n/index.js';
import { resolveTheme, themeChoice, themePref, THEMES, SUN_STATES } from './theme.js';
import { attention, commands, applyConfig, isScript, readOnlyEntity, shownFloor } from './model.js';
import { musicCommands, groupable, stepVolume, target, tempGroup } from './music.js';
import { needsOnboarding, startOnboarding, isLastStep, moveStep, toggleRoom, applyOnboarding, normalizeAccess, SIGNIN_MODES, DEVICE_STEPS, deviceOnly } from './onboard.js';
import { CARDS, COST_PERIODS, defaultConfig, normalizeConfig, parseConfig, serializeConfig, edit, netViews, entityOption, homePlace, planBeside, planItems } from './config.js';
import { appView, context } from './views/app.js';
import { markBlocked } from './views/lock.js';
import { SETTINGS_TABS, SETTINGS_AT } from './views/editor.js';
import { climateVisual, climateStatus } from './views/room.js';
import { EV_PERIODS } from './views/ev.js';
import { roomNameRaw } from './views/parts.js';
import { lampStepped, planFree } from './views/plangrid.js';
import { enableDrag } from './drag.js';
import {
  LOCK_SCOPES, LOCK_METHODS, LOCK_IDLE_MINUTES, HOLD_MS, PIN_LENGTH, PIN_TRIES, PIN_WAIT_MS,
  normalizeLock, tabletLock, isBlocked, isPin, hashPin, checkPin, unlockMethod, kindOf as actionKind,
} from './lock.js';
import { createConfigSync } from './sync.js';
import { BUILD } from './build-info.js';
import { startWith, signInPage, goesBack, ringsAloud, timeToGoBack, BACK_MS, START_VIEWS, TYPE_SIZES } from './start.js';
import { danger, dayAhead, NIGHT_CHOICES, rests } from './night.js';
import { machineChoices, machinesNow } from './machines.js';
import { parcelsNow } from './parcels.js';
import { sunLeft } from './sunleft.js';
import { readForecast } from './weather.js';
import { nightScreen } from './views/night.js';
import { bellCamera, bellChoices, bellOf, rangAt, RING_GAP_MS, RING_MS, RING_TIMES } from './doorbell.js';
import { helperChoices, helpersNow } from './helpers.js';
import { leaveCommands, leavePicked, leaving } from './leave.js';
import { ringScreen } from './views/ring.js';
import { addTimer, CHIME_MS, cleanTimers, leftText, moreTime, ready, stopTimer } from './timers.js';
import { chime, dingDong, openSound } from './chime.js';
import { demoAir, readAir } from './air.js';
import { readyScreen } from './views/timer.js';
import { buildId, createUpdate, unused, CHECK_MS } from './update.js';
import { createMeasure } from './measure.js';
import { periodIn } from './costs.js';
import { buildLive, nameOf, applyStates, pickTarget, removeStates, sunFrom, sunTimes, ageMotion } from './live.js';
import { toCommand, tapCommand, NOTHING, answerOf, createPacer, pretend, SLIDERS, undoOf } from './command.js';
import { buildEnergy, deviceNames, energySensors, moneyEntities } from './energy-live.js';
import { buildNetworkLive } from './network-live.js';
import { PIN6, TABLET_RIGHTS, newPin, withTabletChange } from './views/tablet.js';
import { morphChildren } from './morph.js';
import { isField, pullCloses, pullOffset, quietIn, PULL_START_PX } from './pull.js';

const PREFS_KEY = 'hhd.prefs';
const CONFIG_KEY = 'hhd.config';
const DEVICE_KEY = 'hhd.device'; // child lock; belongs to this device, never exported
const PAIRED_KEY = 'hhd.paired'; // this browser is a paired device: it keeps no household data
const CONTACT_KEY = 'hhd.contact'; // when the backend last answered for this device
const REST_KEY = 'hhd.rest'; // this tab showed the night screen, so a page that reloads itself stays dark (boot.js)
const TIMERS_KEY = 'hhd.timers'; // the kitchen timers of this device (timers.js)
const UPDATE_KEY = 'hhd.update'; // the new build this tab last reloaded for, and how often
const SYNCED_KEY = 'hhd.synced'; // the backend has the configuration, so this browser forgets its copy once signed out (pair.js)
const STARTS_KEY = 'hhd.starts'; // when this page was opened, and with which build (measure.js)
const SETUP_KEY = 'hhd.setup'; // whether the first-run setup was started or finished on this device
const IMPORT_MAX_BYTES = 200000;
const THEME_COLORS = { light: '#e9efed', dark: '#0e1413' };
const root = document.getElementById('app');
const toastEl = document.getElementById('toast');
const nightEl = document.getElementById('night');
const ringEl = document.getElementById('ring');

function loadJson(key) {
  try {
    return JSON.parse(window.localStorage.getItem(key) || 'null');
  } catch (err) {
    return null;
  }
}

/** Removes everything this dashboard stored in this browser. */
function wipeLocal() {
  try {
    Object.keys(window.localStorage).filter((key) => key.startsWith('hhd.')).forEach((key) => window.localStorage.removeItem(key));
  } catch (err) {
    // Storage blocked: nothing was stored either.
  }
}

// A paired device that has been out of touch too long (stolen, or switched off for days) starts clean, before anything is shown.
if (mustWipe(loadJson(PAIRED_KEY), loadJson(CONTACT_KEY))) wipeLocal();

// How fast this device is, for Settings, Maintenance (measure.js).
const timing = createMeasure({ build: buildId(BUILD), store: { read: () => loadJson(STARTS_KEY), write: (starts) => saveJson(STARTS_KEY, JSON.stringify(starts)) } });
let wasHidden = document.visibilityState !== 'visible'; // a page that is not on the screen draws nothing
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') timing.canReturn();
  else wasHidden = true;
});
window.addEventListener('online', () => timing.canReturn());

/** Calls fn with the time at which the picture that is drawn now is on the screen. */
function afterPaint(fn) {
  window.requestAnimationFrame(() => window.setTimeout(() => { if (document.visibilityState === 'visible') fn(window.performance.now()); }, 0));
}

/** The household's configuration is cached in this browser, except on a paired device, which keeps no household data at rest. */
function storeConfig() {
  if (loadJson(PAIRED_KEY) === true || (s.me && s.me.kind === 'device')) return;
  saveJson(CONFIG_KEY, serializeConfig(cfg));
}

function saveJson(key, text) {
  try {
    window.localStorage.setItem(key, text);
  } catch (err) {
    // Private mode or blocked storage: the setting simply lasts for this visit.
  }
}

const stored = loadJson(PREFS_KEY);
const prefs = stored && typeof stored === 'object' ? stored : {};
const browserLang = (navigator.language || 'en').toLowerCase().startsWith('nl') ? 'nl' : 'en';

const s = {
  lang: LANGS.includes(prefs.lang) ? prefs.lang : browserLang,
  theme: themePref(themeChoice(prefs)),
  sun: 'above', // Phase 1 mock. Phase 2 takes this from the Home Assistant sun state.
  layout: 'desktop',
  netWidth: 0,
  view: 'home',
  room: null,
  roomCfg: false,
  settings: false,
  settingsTab: 'device', // views/editor.js, SETTINGS_TABS
  earlier: null, // earlier versions of the household's settings: [{ revision, until, parts }]
  floor: null, // the floor chosen on this screen; null is the ground floor (shownFloor)
  netTab: 'network',
  netView: 'all',
  site: 'site_01',
  device: null,
  evPeriod: 'day',
  start: START_VIEWS.includes(prefs.start) ? prefs.start : 'home', // this device's start screen
  back: typeof prefs.back === 'boolean' ? prefs.back : null, // back to it after a while; null follows the kind of device (goesBack)
  night: NIGHT_CHOICES.includes(prefs.night) ? prefs.night : null, // when the night screen shows; null follows the kind of device (nightChoice)
  ringSound: typeof prefs.ringSound === 'boolean' ? prefs.ringSound : null, // ring aloud when somebody is at the door; null follows the kind of device (ringsAloud)
  paired: loadJson(PAIRED_KEY) === true, // which kind this is, until the backend says so
  attnAll: false, // the attention card with everything in it
  type: TYPE_SIZES.includes(prefs.type) ? prefs.type : 'normal', // how large the text is on this device
  costSpan: COST_PERIODS.includes(prefs.costSpan) ? prefs.costSpan : 'day', // what the costs card counts, remembered on this device
  costBar: null, // the bar on that card that says what it cost
  calWeek: 0, // the Week card's week, counted from the current one (-1 to 4)
  menu: null,
  edit: false, // card layout edit mode
  planEdit: false, // floors and rooms editor
  planItem: null, // the room or part chosen on its grid
  planLamp: null, // the lamp chosen in that room
  houseEdit: false, // what the house on the Energy screen looks like
  roomy: true, // wide enough for cards on both sides of the floor plan
  confirm: null, // a destructive action waiting for its second tap
  lock: normalizeLock((loadJson(DEVICE_KEY) || {}).lock),
  locked: false, // set below: a device with the child lock on starts locked
  pinPad: false,
  pinEntry: '',
  pinWrong: false, // the last PIN was wrong, until the next digit
  pinNew: '', // the PIN being typed in the settings, saved by its button
  diag: null, // filled while the settings are open
  measured: null, // the same
  grouping: false, // the sheet for temporary speaker groups
  leaving: false, // the sheet for going out or to bed
  timing: false, // the sheet with the kitchen timers
  timers: cleanTimers(loadJson(TIMERS_KEY)),
  timerForm: { name: '' },
  staysOn: 'wakeLock' in navigator, // this browser can keep the screen on while a timer runs
  leavePick: {}, // what was ticked or unticked there by hand
  undo: null, // the commands that put the last tap for several devices back, while the toast offers it
  favForm: { name: '', url: '' }, // the favourite being typed in the settings
  musicSel: null, // the speaker or group the music card shows
  favOn: typeof prefs.favOn === 'string' ? prefs.favOn : null, // the speaker or group this device plays favourites on; null follows the card (favTarget)
  musicPick: [], // speakers ticked in that sheet
  onboard: null, // the first-run setup while it is open
  access: normalizeAccess((loadJson(SETUP_KEY) || {}).access), // connection and sign-in choices (designs)
  me: null, // who is signed in, from the backend; null without one
  devices: null, // paired devices, for a signed-in person
  ha: null, // the backend's Home Assistant connection, in live mode only
  downAt: null, // live mode: since when the connection is gone, as { h, m }
  pairForm: { code: '', name: '' },
  tablet: null, // GET /api/tablet: a tablet its own lock, a person every tablet's settings (step 10)
  pin6: null, // the 6-digit pad: { mode: 'household' | 'unlock' | 'set', device, which, entry, first }
  tabletOpen: null, // the tablet whose lock and rights a person has open in the settings
  camTick: 0, // camera snapshots on screen are fetched again each time this changes
  picturesGone: [], // addresses of people's pictures and covers that did not come; asked for again after a while
};
s.locked = s.lock.enabled;
const d = createFixture();
// The configuration (names the user typed, links to areas and entities). With
// a backend that signs people in it belongs to the household and lives there
// (see syncConfig below); this browser keeps a copy so it starts at once. Without
// one it stays in this browser and is never sent anywhere.
// A clean device starts with the setup. A locked one never does: it was set up before.
if (!s.locked && needsOnboarding(loadJson(CONFIG_KEY), loadJson(SETUP_KEY))) s.onboard = startOnboarding();
let cfg = normalizeConfig(loadJson(CONFIG_KEY), d);
applyConfig(d, cfg);
let i18n = createI18n(s.lang);
let lastSheet = null;
let pageAt = null; // where the page behind the open sheet was: { view, y }
let focusNext = null;
let airOf = null; // the room whose day of air was asked for (loadAir)
let costsAsked = false; // whether the energy screen asked for what the days before cost (loadCosts)
let scrollNext = null; // a selector the next render brings into view
let sheetTop = false; // the next render starts the open sheet at its top
let sheetScroll = 0; // how far the sheet was scrolled, also while a PIN pad is in its place
let toastTimer = 0;
let idleTimer = 0;
let resting = false; // the night screen is over the dashboard
let usedAt = Date.now() - (restNote() ? BACK_MS : 0); // the last touch or key press
let backAt = 0; // when it last went back to the start screen by itself
let holdTimer = 0;
let pinFails = 0;
let pinBlockedUntil = 0;
let pull = null; // a sheet being pulled down, see pullStart
let touching = false; // a finger is on the screen: live updates wait (quietIn)
let scrolledAt = 0; // when anything last scrolled, momentum included
let pressedAt = 0; // a mouse button went down on the page (a finger: touching); 0 once let go
// A button let go outside the window sends no mouseup; it stops holding renders back after this.
const PRESS_MAX_MS = 10_000;
let releasedAt = 0; // when the last finger or button let go: its click comes next
let editedAt = 0; // when a field last got the focus or was typed in (quietIn)
let editedField = null; // the field editedAt belongs to
let soonTimer = 0;
let suppressClick = false; // the click that ends a pull is not a tap

let drawn = prefs.drawn; // the theme last shown: the next visit starts with it (boot.js), before the sun is known
const savePrefs = () => saveJson(PREFS_KEY, JSON.stringify({ lang: s.lang, mode: s.theme.mode, manual: s.theme.manual, costSpan: s.costSpan, start: s.start, ...(s.back === null ? {} : { back: s.back }), ...(s.night === null ? {} : { night: s.night }), ...(s.ringSound === null ? {} : { ringSound: s.ringSound }), ...(s.favOn === null ? {} : { favOn: s.favOn }), ...(s.type === 'normal' ? {} : { type: s.type }), drawn }));
const saveDevice = () => saveJson(DEVICE_KEY, JSON.stringify({ lock: s.lock }));
let setupState = s.onboard ? 'started' : 'done';
const saveSetup = (state) => {
  setupState = state || setupState;
  saveJson(SETUP_KEY, JSON.stringify({ [setupState]: true, access: s.access }));
};
if (s.onboard) saveSetup('started');

const TOAST_MS = 3200;
const UNDO_MS = 9000;
/** `undo`: commands that put back what was just done, behind a button in the message. */
function toast(key, params, undo = []) {
  toastEl.textContent = i18n.tx(key, params);
  s.undo = undo.length ? undo : null;
  if (s.undo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-btn';
    button.setAttribute('data-action', 'undo');
    button.textContent = i18n.tx('toast.undo');
    toastEl.append(button);
  }
  toastEl.classList.toggle('has-undo', Boolean(s.undo));
  toastEl.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, s.undo ? UNDO_MS : TOAST_MS);
}
function hideToast() {
  window.clearTimeout(toastTimer);
  if (s.undo && toastEl.contains(document.activeElement)) { // somebody is on the button with the keyboard
    toastTimer = window.setTimeout(hideToast, TOAST_MS);
    return;
  }
  toastEl.classList.remove('is-visible');
  s.undo = null;
}

/** On a smaller screen the floor plan has one column beside it. */
const roomyNow = () => window.matchMedia('(min-width: 1280px)').matches;

function currentLayout() {
  if (window.matchMedia('(max-width: 699px), (max-height: 499px)').matches) return 'phone';
  if (window.matchMedia('(min-width: 1100px)').matches) return 'desktop';
  return window.matchMedia('(min-width: 900px)').matches ? 'landscape' : 'tablet';
}

/** Positions come from data-style and are applied through the CSSOM, which a strict style-src allows. */
function applyStyles(scope) {
  scope.querySelectorAll('[data-style]').forEach((el) => {
    el.style.cssText = el.getAttribute('data-style');
  });
}

const sheetKey = () => {
  if (s.pinPad) return 'pin';
  if (s.onboard && !s.locked) return `onboard/${s.onboard.step}`;
  if (s.settings) return 'settings';
  if (s.grouping) return 'speakers';
  if (s.leaving) return 'leave';
  if (s.timing) return 'timer';
  return s.room ? `${s.room}${s.roomCfg ? '/config' : ''}` : null;
};
// Which control gets the focus back when a sheet closes.
const OPENERS = { settings: 'settings::', pin: 'unlock::', speakers: 'music-group::', leave: 'leave::', timer: 'timer::' };

/** What the browser on this device can do. Shown in the settings, since a tablet has no console. */
function diagnostics() {
  const supports = (prop, value) => Boolean(window.CSS && window.CSS.supports && window.CSS.supports(prop, value));
  const works = (fn) => {
    try {
      return Boolean(fn());
    } catch (err) {
      return false;
    }
  };
  return {
    agent: navigator.userAgent,
    width: window.innerWidth,
    height: window.innerHeight,
    touch: navigator.maxTouchPoints > 0,
    checks: [
      { id: 'storage', ok: works(() => { window.localStorage.setItem('hhd.probe', '1'); window.localStorage.removeItem('hhd.probe'); return true; }) },
      { id: 'plural', ok: works(() => new Intl.PluralRules('nl').select(1)) },
      { id: 'currency', ok: works(() => new Intl.NumberFormat('nl', { style: 'currency', currency: 'EUR' }).format(1)) },
      { id: 'cssEscape', ok: works(() => window.CSS.escape('a:b') === 'a\\:b') },
      { id: 'matchMedia', ok: works(() => window.matchMedia('(min-width: 1px)').matches) },
      { id: 'pointer', ok: 'PointerEvent' in window },
      { id: 'file', ok: 'FileReader' in window && 'Blob' in window && works(() => window.URL.createObjectURL) },
      { id: 'backdrop', ok: supports('backdrop-filter', 'blur(1px)') || supports('-webkit-backdrop-filter', 'blur(1px)') },
      { id: 'clipPath', ok: supports('clip-path', 'inset(50%)') || supports('-webkit-clip-path', 'inset(50%)') },
      { id: 'colorScheme', ok: supports('color-scheme', 'dark') },
    ],
  };
}

/** A control by its name for the focus. A room's sheet can have the same one as the card behind it. */
const find = (id) => {
  const same = `[data-fid="${window.CSS.escape(id)}"]`;
  return root.querySelector(`.sheet ${same}`) || root.querySelector(same);
};

/**
 * Draw the app. patch (background updates) keeps every node that did not
 * change (morph.js); a tap draws afresh, so a sheet opens at its top.
 */
let booted = false; // set once there is a house to draw: the demo, or the first states of the real one
function render({ patch = false } = {}) {
  if (!booted) return; // until then the house is the demo's
  if (resting) return; // nobody sees it; the first touch draws it as it is then
  // A render would replace the sheet under the finger; it waits for the release.
  if (pull && pull.active) {
    pull.renderLater = true;
    return;
  }
  const active = document.activeElement;
  const fid = active && active.getAttribute ? active.getAttribute('data-fid') : null;
  const scroller = root.querySelector('[data-scroll]');
  if (scroller) sheetScroll = scroller.scrollTop;
  s.failed = s.settings ? [...failures].map(([name, f]) => ({ name, ...f })) : [];
  s.measured = s.settings ? { ...timing.report(s.layout === 'phone' ? 'phone' : 'tablet'), live: liveState.on } : null;
  const c = context(s, d, i18n, cfg);
  const sheet = sheetKey();
  if (sheet && !lastSheet) pageAt = { view: s.view, y: window.scrollY };

  const fresh = document.createElement('template');
  fresh.innerHTML = appView(c);
  markBlocked(fresh.content, s);
  // Only a field in use is left alone: a button that was just tapped has the focus too, and must show the new state.
  if (patch && root.firstChild) morphChildren(root, fresh.content, active && isField(active) ? active : null);
  else root.replaceChildren(fresh.content);
  applyStyles(root);

  const html = document.documentElement;
  const theme = resolveTheme(s.theme, s.sun);
  html.setAttribute('lang', s.lang);
  html.setAttribute('data-theme', theme);
  html.setAttribute('data-type', s.type);
  html.classList.toggle('has-sheet', Boolean(sheet));
  html.classList.toggle('is-locked', s.locked);
  html.classList.toggle('has-lock', s.lock.enabled);
  document.title = `${i18n.tx(`nav.${s.view}`)} · ${i18n.tx('app.title')}`;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[theme]);
  if (theme !== drawn) {
    drawn = theme;
    savePrefs();
  }

  const nextScroller = root.querySelector('[data-scroll]');
  if (nextScroller && sheet === lastSheet) nextScroller.scrollTop = sheetTop ? 0 : sheetScroll;
  sheetTop = false;
  let target = fid ? find(fid) : null;
  if (sheet && sheet !== lastSheet) target = root.querySelector('.sheet-close');
  if (!sheet && lastSheet) target = find(OPENERS[lastSheet] || `room:${lastSheet.split('/')[0]}:`) || target;
  if (focusNext) {
    target = find(focusNext) || target;
    focusNext = null;
    if (target && target.select) target.select();
  }
  if (target) target.focus({ preventScroll: true });
  // An iPhone moves the page behind the sheet when its keyboard opens, and leaves it there.
  if (!sheet && lastSheet && pageAt.view === s.view && pageAt.y !== window.scrollY) window.scrollTo(0, pageAt.y);
  lastSheet = sheet;
  const show = scrollNext && root.querySelector(scrollNext);
  scrollNext = null;
  if (show) {
    // The bar of the layout mode sticks to the top of the page, and is as high as its text needs.
    const bar = sheet ? null : root.querySelector('.banner.is-edit');
    if (bar) show.style.scrollMarginTop = `${bar.offsetHeight + 24}px`;
    show.scrollIntoView({ block: 'start' });
  }

  measure();
}

/** What quietIn needs now. A field counts only while it still has the focus. */
function quiet() {
  const a = document.activeElement;
  const field = a && root.contains(a) && isField(a) ? a : null;
  // A focus event is not fired everywhere (a page without the focus), so a
  // newly focused field is noticed here as well.
  if (field && field !== editedField) editedAt = Date.now();
  editedField = field;
  return quietIn({ now: Date.now(), touching, pressing: Date.now() - pressedAt < PRESS_MAX_MS, scrolledAt, releasedAt, editedAt: field ? editedAt : 0 });
}

/**
 * A render that nobody asked for (data arriving, a timer) waits until it
 * cannot undo what the user is doing (quietIn). A tap still renders at once.
 */
function renderSoon() {
  if (!soonTimer) soonTimer = window.setTimeout(renderWhenQuiet, 0);
}
function renderWhenQuiet() {
  const wait = quiet();
  if (wait) {
    soonTimer = window.setTimeout(renderWhenQuiet, wait);
    return;
  }
  soonTimer = 0;
  render({ patch: true });
}

/** Cards of different heights leave no gaps: each takes as many thin rows as it is high, and the next one fills the shortest column. */
const PACK_ROW = 4; // grid-auto-rows of .is-packed
function packCards() {
  root.querySelectorAll('.grid-energy, .grid-home').forEach((grid) => {
    const cards = Array.from(grid.children);
    grid.classList.remove('is-packed');
    cards.forEach((card) => { card.style.gridRowEnd = ''; });
    const style = window.getComputedStyle(grid);
    if (style.gridTemplateColumns.split(' ').length < 2) return;
    const gap = parseFloat(style.columnGap) || 0;
    const heights = cards.map((card) => card.getBoundingClientRect().height);
    grid.classList.add('is-packed');
    cards.forEach((card, i) => { card.style.gridRowEnd = `span ${Math.ceil((heights[i] + gap) / PACK_ROW)}`; });
  });
}

/** The network map is laid out for its real pixel width; re-render once if that changed. */
function measure() {
  packCards();
  const map = document.getElementById('netmap');
  if (!map) return;
  const width = Math.round(map.parentElement.clientWidth - 2 * parseFloat(window.getComputedStyle(map.parentElement).paddingLeft));
  if (width > 0 && Math.abs(width - s.netWidth) > 4) {
    s.netWidth = width;
    render();
  }
}

/**
 * Derive the screen from the address. background (live data, another
 * device's configuration) only re-checks what the address points at: an open
 * menu and an armed second tap stay, or every update would close them.
 */
function route({ background = false } = {}) {
  // Room ids are the demo's room_NN or, live, Home Assistant area ids.
  const match = /^#\/(home|energy|network)(?:\/(settings|speakers|leave|[a-z0-9_]{1,60}))?(?:\/(config))?$/.exec(window.location.hash);
  s.view = match ? match[1] : s.start;
  if (s.view === 'network' && !netViews(cfg).length) s.view = 'home'; // no source, no network screen
  const sub = match ? match[2] : null;
  // A locked device shows no settings, whatever the address says.
  const had = s.settings;
  s.settings = sub === 'settings' && !s.locked;
  if (s.settings && !had) loadMachineChoices();
  s.grouping = sub === 'speakers' && s.view === 'home';
  if (!s.grouping) s.musicPick = [];
  s.leaving = sub === 'leave' && s.view === 'home';
  if (!s.leaving) s.leavePick = {};
  s.timing = sub === 'timer' && s.view === 'home';
  s.room = sub && sub !== 'settings' && ROOM_VIEWS.includes(s.view) && d.rooms[sub] ? sub : null;
  s.roomCfg = Boolean(s.room && match[3]) && !s.locked;
  if (s.room !== airOf) loadAir();
  if (s.view === 'energy' && !costsAsked) loadCosts();
  costsAsked = s.view === 'energy';
  s.diag = s.settings ? diagnostics() : null;
  if (!s.settings) s.pinNew = '';
  if (s.room) s.floor = d.rooms[s.room].floor;
  if (!d.floors.some((fl) => fl.id === s.floor)) s.floor = null;
  if (!netViews(cfg).includes(s.netView)) s.netView = 'all';
  if (background) return;
  s.menu = null;
  s.confirm = null;
}

/** Store the configuration and rebuild everything derived from it. */
function commit() {
  // A paired tablet has no way to edit; should a change slip through, undo it.
  if (sync.on() && s.me && s.me.kind === 'device') {
    cfg = normalizeConfig(loadJson(CONFIG_KEY), d);
    applyConfig(d, cfg);
    route();
    toast('toast.configOnPhone');
    return Promise.resolve();
  }
  storeConfig();
  applyConfig(d, cfg);
  if (liveState.ready) liveEnergy(); // a changed energy sensor shows at once
  workOutHome();
  route();
  return pushConfig();
}

// The household's configuration on the backend (sync.js); this browser keeps a copy.
const sync = createConfigSync({
  fetch: (...args) => window.fetch(...args),
  canWrite: () => Boolean(s.me && s.me.kind === 'person'),
  editing: () => Boolean(s.edit),
  hasLocal: () => Boolean(loadJson(CONFIG_KEY)),
  current: () => cfg,
  toast,
  adopt(config) {
    cfg = normalizeConfig(config, d);
    storeConfig();
    // The household is set up already: this device gets only its own steps (language and theme, child lock).
    if (s.onboard && !deviceOnly(s.onboard)) s.onboard = startOnboarding(paired() ? DEVICE_STEPS.filter((id) => id !== 'lock') : DEVICE_STEPS);
    applyConfig(d, cfg);
    if (liveState.ready) liveEnergy(); // another device may have chosen other sensors
    workOutHome(); // or other machines and helpers
    loadWeek(); // another device may have chosen other calendars
    route({ background: true });
    renderSoon();
  },
});
/** The backend has this configuration too, so signing out may clear it here; the setup is not shown again for that. */
function markSynced() {
  if (!s.me || s.me.kind !== 'person' || !sync.config() || sync.unsaved()) return;
  saveJson(SYNCED_KEY, 'true');
  if (!s.onboard) saveSetup('done');
}
const pushConfig = () => sync.push().then(markSynced).then(loadEarlier);
const syncConfig = () => sync.pull().then(markSynced);

const go = (hash) => {
  if (window.location.hash === hash) return true;
  window.location.hash = hash;
  return false; // the hashchange handler renders
};

/** A room opens over the screen it was tapped on: the floor plan, or the house on the Energy screen. */
const ROOM_VIEWS = ['home', 'energy'];
const roomHash = (id, more = '') => `#/${ROOM_VIEWS.includes(s.view) ? s.view : 'home'}/${id}${more}`;

/** Everything that was opened or being edited, closed. Edits are kept: each was stored as it was made. */
function closeAll() {
  s.edit = false;
  s.planEdit = false;
  s.houseEdit = false;
  s.attnAll = false;
  s.pinPad = false;
  s.pinEntry = '';
  if (s.pin6 && s.pin6.mode === 'set') s.pin6 = null; // a new PIN that was half typed
}

/** Nobody touched this device for ten minutes: it goes back to its start screen, as the next one expects to find it. */
function goBack() {
  if (!timeToGoBack(s, { usedAt, backAt })) return;
  backAt = Date.now();
  closeAll();
  s.floor = null;
  if (s.calWeek) {
    s.calWeek = 0;
    loadWeek();
  }
  if (go(`#/${s.start}`)) {
    route();
    render();
  }
  window.scrollTo(0, 0);
}
window.setInterval(goBack, 30_000);

/** Whether this tab showed the night screen before it was loaded again. Without storage: no. */
function restNote(on) {
  try {
    if (on === undefined) return window.sessionStorage.getItem(REST_KEY) === '1';
    if (on) window.sessionStorage.setItem(REST_KEY, '1');
    else window.sessionStorage.removeItem(REST_KEY);
  } catch (err) { /* storage blocked: a page that reloads itself is light for a moment */ }
  return false;
}

/** The night screen comes and goes (night.js), and its clock moves on. Never while the page starts: its first picture is the house. */
function nightCheck() {
  if (!booted || readyShown) return;
  const on = rests(s, { usedAt, alarm: danger(attention(d)) });
  if (!on) {
    if (resting) wake();
    else restNote(false);
    if (!resting) document.documentElement.classList.remove('is-night');
    return;
  }
  if (!resting) {
    resting = true;
    restNote(true);
    loadNight();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    root.inert = true; // for a screen reader and the keyboard; the night screen itself lies over it
    root.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.add('is-night');
    nightEl.hidden = false;
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', '#000000');
  attempt('screen/night', () => {
    nightEl.innerHTML = nightScreen(context(s, d, i18n, cfg));
    applyStyles(nightEl);
  }, () => { nightEl.textContent = ''; });
}

/** The dashboard is back, as it is now. */
function wake() {
  resting = false;
  restNote(false);
  nightEl.hidden = true;
  nightEl.textContent = '';
  root.inert = false;
  root.removeAttribute('aria-hidden');
  document.documentElement.classList.remove('is-night');
  render();
}
window.setInterval(nightCheck, 10_000);
// The whole tap is the night screen's: taken away at the first touch, the rest of it would land on what is under it.
nightEl.addEventListener('click', () => { resetIdle(); wake(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  goBack();
  nightCheck();
});

/** Something that lies over the whole page, and the way back: to the control that had the focus. */
let underOver = null;
function showOver(name, draw) {
  const active = document.activeElement;
  if (ringEl.hidden) underOver = active && root.contains(active) ? active.getAttribute('data-fid') : null;
  attempt(name, () => { ringEl.innerHTML = draw(); }, () => { ringEl.textContent = ''; });
  ringEl.hidden = false;
  root.inert = true;
  root.setAttribute('aria-hidden', 'true');
  const button = ringEl.querySelector('.ring-close');
  if (button) button.focus({ preventScroll: true });
}
function hideOver() {
  ringEl.hidden = true;
  ringEl.textContent = '';
  root.inert = false;
  root.removeAttribute('aria-hidden');
  const back = underOver && find(underOver);
  underOver = null;
  if (back) back.focus({ preventScroll: true });
}

// ----- Kitchen timers (timers.js) -----
let readyShown = ''; // which timers the screen says are ready
let ticking = 0;
let soundUntil = 0;
let sounded = 0;
let awake = null; // the browser's promise to keep the screen on
/** Every second while a timer runs: count down in place, and say it when one is ready. Somebody at the door goes first. */
function tickTimers() {
  const now = Date.now();
  for (const el of document.querySelectorAll('[data-timer]')) {
    const timer = s.timers.find(({ id }) => String(id) === el.dataset.timer);
    if (timer) el.textContent = leftText(timer.end, now);
  }
  const done = ready(s.timers, now);
  const key = done.map(({ id, end }) => `${id}:${end}`).join();
  if (key && key !== readyShown && !ring) {
    if (resting) wake();
    usedAt = now;
    if (done.some(({ end }) => now - end < CHIME_MS)) soundUntil = now + CHIME_MS;
    readyShown = key;
    showOver('screen/timer', () => readyScreen(context(s, d, i18n, cfg), done));
  } else if (!key && readyShown) {
    readyShown = '';
    hideOver();
    nightCheck();
  }
  if (key && now < soundUntil && now - sounded >= 1800) {
    sounded = now;
    chime();
  }
  if (s.timers.length) stayAwake();
}
function setTimers(list) {
  s.timers = list;
  saveJson(TIMERS_KEY, JSON.stringify(list));
  window.clearInterval(ticking);
  ticking = list.length ? window.setInterval(tickTimers, 1000) : 0;
  if (!list.length && awake && awake.release) awake.release();
  if (list.length && awake === 'no') awake = null;
  tickTimers();
}
/** The screen stays on while a timer runs, where the browser can. The browser lets go when the page is hidden. */
function stayAwake() {
  if (awake || !s.staysOn || document.visibilityState !== 'visible') return;
  awake = 'asked';
  // eslint-disable-next-line compat/compat -- Safari has it from 16.4; staysOn says whether this one does
  navigator.wakeLock.request('screen').then((lock) => {
    awake = lock;
    lock.addEventListener('release', () => { awake = null; });
    if (!s.timers.length) lock.release();
  }, () => { awake = 'no'; });
}

// ----- Somebody rings (doorbell.js) -----
let ring = null; // { at, camera, test, used, shown }
let ringTimer = 0;
let ringSounds = 0;
/** Ding dong, a few times, until the door is closed on the screen. */
function soundRing(times) {
  if (!ring || !times) return;
  dingDong();
  ringSounds = window.setTimeout(soundRing, RING_GAP_MS, times - 1);
}
/** The door over everything else, for a minute or until somebody closes it. It wakes the night screen, which comes back by itself. */
function ringNow(at, test = false) {
  const used = ring ? ring.used : usedAt;
  if (resting) wake();
  usedAt = Date.now();
  ring = { at, test, camera: bellCamera(d, cfg, bellOf(d.bellStates || {}, cfg)), used, shown: usedAt };
  showOver('screen/ring', () => ringScreen(context(s, d, i18n, cfg), ring));
  window.clearTimeout(ringTimer);
  ringTimer = window.setTimeout(closeRing, RING_MS);
  window.clearTimeout(ringSounds);
  if (ringsAloud(s)) soundRing(RING_TIMES);
}
function closeRing(byHand = false) {
  if (!ring) return;
  // Nobody was there: the night screen is back where it was.
  if (byHand) usedAt = Date.now();
  else if (usedAt === ring.shown) usedAt = ring.used;
  ring = null;
  window.clearTimeout(ringTimer);
  window.clearTimeout(ringSounds);
  hideOver();
  readyShown = '';
  tickTimers(); // a timer that was ready meanwhile
  nightCheck();
}
/** Called with the states this screen knew and the ones that just came. */
function checkBell(known, set) {
  const bell = bellOf(set, cfg);
  const at = bell && set[bell] ? rangAt(known[bell], set[bell]) : null;
  if (at !== null) ringNow(at);
}

/** Lock the device and go back to its start screen, with sheets and edit modes closed. */
function lockNow() {
  window.clearTimeout(idleTimer);
  if (paired()) api('POST', '/api/lock', { action: 'lock' }).then(loadTablet);
  s.locked = true;
  closeAll();
  if (go(`#/${s.start}`)) {
    route();
    render();
  }
}

/** Restart the countdown to the automatic lock. Called on every touch and key press. */
function resetIdle() {
  window.clearTimeout(idleTimer);
  usedAt = Date.now();
  if (s.lock.enabled && !s.locked) idleTimer = window.setTimeout(lockNow, s.lock.idle * 60000);
}

const paired = () => Boolean(s.me && s.me.kind === 'device');
const privateWaits = () => paired() && !(s.tablet && s.tablet.level === 'household');

/** What the page must know: asked again until there is an answer (ask.js). */
const ask = createAsk({ fetch: (...args) => window.fetch(...args) });

/** One JSON request to the backend: { status, body }; status 0 when it could not be reached. */
function api(method, path, body) {
  const init = { method, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  return window.fetch(path, init)
    .then((res) => res.json().catch(() => null).then((json) => ({ status: res.status, body: json })))
    .catch(() => ({ status: 0, body: null }));
}

/** Calendar events and the network are loaded when the household window opens and dropped when it closes. */
function privateChanged(open) {
  if (!liveState.on) return;
  syncConfig(); // the configuration's private parts come and go with the window
  if (open) {
    loadCalendars();
    loadWeek();
    loadNetwork();
    return;
  }
  d.week = null;
  d.calendars = [];
  liveState.network = null;
  d.network = buildNetworkLive(null);
}

/** The backend locks every paired tablet, so its screen always has the lock, and shows it as the backend has it. */
function followLock(tablet) {
  s.lock = tabletLock(s.lock, tablet);
  const locked = tablet.level === 'locked' && !s.onboard; // the first setup of a new tablet is finished first
  if (locked === s.locked) return;
  s.locked = locked;
  resetIdle();
  route({ background: true });
}

/** The lock as the backend keeps it (step 10). A backend without commands answers 404: nothing changes. */
function loadTablet() {
  return ask('/api/tablet', (body) => {
    if (!body || (paired() && !body.level)) return false;
    const was = s.tablet && s.tablet.level;
    s.tablet = body;
    if (paired()) followLock(body);
    if (paired() && (was === 'household') !== (body.level === 'household')) privateChanged(body.level === 'household');
    renderSoon();
    return true;
  });
}

/**
 * A person's change to a tablet or to commands. With `shown` (one tablet's
 * change) it shows at once; the settings are read back from the backend, and
 * only then the answer as a toast, so "Saved" never comes before the switch moves.
 */
function tabletSave(method, path, body, shown = null) {
  if (shown) {
    s.tablet = withTabletChange(s.tablet, body.device, shown);
    render();
  }
  return api(method, path, body).then(({ status, body: answer }) => {
    const error = String((answer && answer.error) || '');
    const message = status === 200 ? 'tablet.saved'
      : (/same/.test(error) ? 'tablet.samePin' : (/recent sign-in/.test(error) ? 'tablet.recent' : 'household.failed'));
    return loadTablet().then(() => toast(message));
  });
}

/** Close the 6-digit pad; after setting a PIN the focus is back on the button that opened it. */
function closePin6() {
  if (s.pin6 && s.pin6.mode === 'set') focusNext = `tablet-pin:${s.pin6.device}:${s.pin6.which}`;
  s.pin6 = null;
}

/** Six digits typed: the household or unlock PIN goes to the backend; a person's new PIN is saved once it is typed twice. */
function submitPin6() {
  const p = s.pin6;
  if (p.mode === 'set') {
    const chosen = newPin(p);
    if (p.wrong) toast('tablet.pinDiffers');
    if (!chosen) return;
    closePin6();
    tabletSave('PUT', '/api/tablet/pin', { device: p.device, which: p.which, pin: chosen });
    return;
  }
  const pin = p.entry;
  p.entry = '';
  api('POST', '/api/lock', { action: p.mode === 'household' ? 'household' : 'unlock', pin }).then(({ status, body }) => {
    const error = String((body && body.error) || '');
    if (status === 200) {
      s.pin6 = null;
      if (p.mode === 'unlock' && s.locked) unlock();
      loadTablet();
      render();
      return;
    }
    if (/PIN off/.test(error)) {
      s.pin6 = null;
      loadTablet(); // the way to unlock may be gone with it
    }
    if (s.pin6 && status === 403) s.pin6.wrong = true;
    if (status === 429) toast('household.wait');
    else if (/PIN off/.test(error)) toast('household.off');
    else if (status === 403) toast('household.wrong');
    else toast('household.failed');
    render();
  });
}

// The backend ends an unlocked window after the idle time without use; touches say it is in use.
let activeAt = 0;
function activePing() {
  if (!paired() || !s.tablet || s.tablet.level === 'locked' || Date.now() - activeAt < 60_000) return;
  activeAt = Date.now();
  api('POST', '/api/lock', { action: 'active' }).then(({ status, body }) => {
    if (status === 200 && body && body.level && body.level !== s.tablet.level) loadTablet();
  });
}

function unlock() {
  s.locked = false;
  s.pinPad = false;
  s.pinEntry = '';
  pinFails = 0;
  resetIdle();
  render();
  toast('toast.unlocked');
}

const lockedHint = () => toast({ hold: 'toast.lockedHold', pin: 'toast.lockedPin', none: 'lock.unlockNone' }[unlockMethod(s.lock)]);

function endHold() {
  window.clearTimeout(holdTimer);
  holdTimer = 0;
  const button = root.querySelector('.is-holding');
  if (button) button.classList.remove('is-holding');
}

/** Press and hold: the lock opens only when the press lasts the full time. */
function startHold(button) {
  if (holdTimer || !s.locked || unlockMethod(s.lock) !== 'hold') return;
  button.classList.add('is-holding');
  holdTimer = window.setTimeout(() => {
    endHold();
    unlock();
    // A paired tablet unlocks on the backend too (the everyday commands it was given, when commands are on).
    if (paired()) api('POST', '/api/lock', { action: 'unlock', method: 'hold' }).then(loadTablet);
  }, HOLD_MS);
}

function exportConfig() {
  const url = window.URL.createObjectURL(new window.Blob([serializeConfig(cfg)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'dashboard-config.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  toast('toast.exportDone');
}

/** An import replaces the configuration only when the whole file is valid. */
function importConfig(file) {
  if (!file) return;
  if (file.size > IMPORT_MAX_BYTES) {
    toast('toast.importInvalid');
    return;
  }
  const reader = new window.FileReader();
  reader.onload = () => {
    const next = parseConfig(String(reader.result), d);
    if (next) {
      cfg = next;
      commit();
    }
    render();
    toast(next ? 'toast.importDone' : 'toast.importInvalid');
  };
  reader.onerror = () => toast('toast.importInvalid');
  reader.readAsText(file);
}

/** Destructive actions need a second tap on the same button. Returns true on that second tap. */
function confirmed(key) {
  if (s.confirm === key) return true;
  s.confirm = key;
  return false;
}

// Each action returns false when a later event (hashchange) will render instead.
const actions = {
  menu(arg) {
    s.menu = s.menu === arg ? null : arg;
  },
  lang(arg) {
    if (!LANGS.includes(arg)) return;
    s.lang = arg;
    i18n = createI18n(arg);
    savePrefs();
  },
  theme(arg) {
    if (!THEMES.includes(arg)) return;
    s.theme = themePref(arg);
    savePrefs();
  },
  sun(arg) {
    // Live: the sun comes from Home Assistant, the demo switch is not offered.
    if (SUN_STATES.includes(arg) && !s.sunLive) s.sun = arg;
  },
  floor(arg) {
    if (d.floors.some((fl) => fl.id === arg)) s.floor = arg;
  },
  room: (arg) => (d.rooms[arg] ? go(roomHash(arg)) : true),
  'close-sheet': () => go(`#/${s.view}`),
  /** at: a section to open the settings at (SETTINGS_AT). */
  settings(at) {
    s.settingsTab = SETTINGS_AT[at] || SETTINGS_TABS[0];
    loadEarlier();
    scrollNext = SETTINGS_AT[at] ? `#set-${at}` : null;
    return go(`#/${s.view}/settings`);
  },
  'settings-tab'(tab) {
    if (!SETTINGS_TABS.includes(tab)) return;
    s.settingsTab = tab;
    loadEarlier();
    sheetTop = true;
  },
  climate: (arg) => commands.toggleClimate(d, arg),
  'ac-mode': (arg, val) => commands.setAcMode(d, arg, val),
  'ac-fan': (arg, val) => commands.setAcFan(d, arg, val),
  'ac-preset': (arg, val) => commands.toggleAcPreset(d, arg, val),
  switch: (arg) => commands.toggleSwitch(d, arg),
  'power-on'(arg) {
    d.switches[arg].on = true;
  },
  light(arg) {
    if (!commands.toggleLight(d, arg)) toast('toast.unreachable');
  },
  'lights-all'(arg, val, el) {
    commands.setRoomLights(d, arg, el.getAttribute('aria-checked') !== 'true');
  },
  /** A value on the energy drawing leads to its card, which lights up for a moment. */
  flow(arg) {
    const card = document.getElementById(`card-${arg}`);
    if (!card) return false;
    card.scrollIntoView({ block: 'center' });
    card.classList.add('is-pointed');
    window.setTimeout(() => card.classList.remove('is-pointed'), 1500);
    return false;
  },
  'net-tab'(arg) {
    s.netTab = arg === 'availability' ? 'availability' : 'network';
  },
  'net-filter'() {
    s.menu = s.menu === 'net-filter' ? null : 'net-filter';
  },
  'net-view'(arg) {
    if (!netViews(cfg).includes(arg)) return;
    s.netView = arg;
    s.device = null;
  },
  site(arg) {
    if (d.network.bySite[arg]) {
      s.site = arg;
      s.device = null;
    }
  },
  device(arg) {
    s.device = s.device === arg ? null : arg;
  },
  zone: (arg) => commands.toggleZone(d, arg),
  // ----- Music. Every command names its target and reaches nothing else. -----
  music(arg, id) {
    const run = { toggle: musicCommands.toggle, stop: musicCommands.stop }[arg];
    if (!run) toast('toast.mock');
    else if (!run(d, cfg, id)) toast('toast.speakerFailed');
    else if (arg === 'stop') toast('toast.castStopped');
  },
  // Plus and minus: the slider moved by one. Taps in quick succession count from the number on the screen, and like
  // the slider only the newest value is sent once the speaker takes the next command.
  'volume-step'(id, by) {
    const next = stepVolume(d.speakers[id] || (target(d, cfg, id) || {}).player, by);
    if (next === null) return;
    if (!liveState.on) {
      musicCommands.setVolume(d, cfg, id, next);
      return;
    }
    d.speakers[id].volume = next;
    sendCommand('volume', id, String(next), null);
  },
  'speaker-tab'(id) {
    s.musicSel = id;
  },
  'music-group': () => go('#/home/speakers'),
  /** Going out or to bed: what is still on or open. */
  leave: () => go('#/home/leave'),
  'leave-pick'(key, _, el) {
    s.leavePick[key] = el.getAttribute('aria-checked') !== 'true';
  },
  'leave-go'() {
    const cmds = leaveCommands(d, cfg, leavePicked(leaving(d, cfg).off, s.leavePick));
    if (cmds.length) doAll(cmds, cmds.flatMap((cmd) => undoOf(cmd, d, 1)));
  },
  undo() {
    const back = s.undo;
    hideToast();
    if (back) doAll(back);
  },
  // Live these two are commands (sendCommand); the demo changes its own house.
  helper(id) {
    const st = d.demoStates && d.demoStates[id];
    if (!st) return;
    st.s = st.s === 'on' ? 'off' : 'on';
    workOutHome();
  },
  fav(favId, id) {
    s.musicSel = id;
    const fav = cfg.music.favs.find((x) => x.id === favId);
    if (fav && d.speakers[id]) Object.assign(d.speakers[id], { state: 'playing', titleKey: { text: fav.name }, artistKey: null, art: null, cover: null });
  },
  'fav-add'() {
    const wrong = edit.addFavourite(cfg, s.favForm.name, s.favForm.url);
    if (wrong) {
      toast(`toast.fav.${wrong}`);
      return;
    }
    s.favForm = { name: '', url: '' };
    hideToast(); // what was wrong before is not any more
    commit();
  },
  'fav-remove'(id) {
    if (confirmed(`fav:${id}`) && edit.removeFavourite(cfg, id)) commit();
  },
  timer: () => go('#/home/timer'),
  'timer-add'(min) {
    openSound();
    setTimers(addTimer(s.timers, Number(min), s.timerForm.name));
    s.timerForm = { name: '' };
  },
  'timer-more'(arg) {
    openSound();
    const [id, min] = arg.split(':').map(Number);
    setTimers(moreTime(s.timers, id, min));
  },
  'timer-stop'(id) {
    setTimers(stopTimer(s.timers, Number(id)));
  },
  /** Seen: what is ready goes, what still runs stays. */
  'timer-ok'() {
    const done = ready(s.timers).map(({ id }) => id);
    setTimers(s.timers.filter(({ id }) => !done.includes(id)));
  },
  'ring-close'() {
    closeRing(true);
    return false;
  },
  /** From the settings: what everybody sees when somebody rings. */
  'ring-test'() {
    ringNow(Date.now(), true);
    return false;
  },
  'music-pick'(id) {
    const at = s.musicPick.indexOf(id);
    if (at < 0) s.musicPick.push(id);
    else s.musicPick.splice(at, 1);
  },
  /** Tick every speaker of a room that can be grouped, or untick them when all are ticked. */
  'music-pick-room'(roomId) {
    const own = groupable(d, cfg).filter((o) => !o.reason && d.rooms[roomId] && d.rooms[roomId].speakers.includes(o.id)).map((o) => o.id);
    const all = own.every((id) => s.musicPick.includes(id));
    s.musicPick = s.musicPick.filter((id) => !own.includes(id)).concat(all ? [] : own);
  },
  'music-group-start'() {
    const id = musicCommands.group(d, cfg, s.musicPick);
    if (!id) {
      toast('toast.groupFailed');
      return true;
    }
    s.musicSel = id;
    s.musicPick = [];
    toast('toast.groupStarted');
    return go('#/home');
  },
  'music-dissolve'(id) {
    const lead = tempGroup(d, id) ? tempGroup(d, id).members[0] : null;
    if (!musicCommands.dissolve(d, id)) return;
    if (s.musicSel === id) s.musicSel = lead;
    toast('toast.groupDissolved');
  },
  'speakers-flag'(flag) {
    if (edit.toggleMusicFlag(cfg, flag)) commit();
  },
  'speakers-show'(key) {
    if (edit.toggleMusicShow(cfg, key)) commit();
  },
  'speakers-use'(id) {
    if (edit.togglePlayer(cfg, id)) commit();
  },
  'speakers-member'(groupId, memberId) {
    if (edit.toggleGroupMember(cfg, groupId, memberId)) commit();
  },
  scene(arg) {
    if (arg === 'all-off') commands.allLightsOff(d);
    if (arg === 'ac-off') commands.setClimateKind(d, 'ac', false);
    if (arg === 'heating-off') commands.setClimateKind(d, 'heating', false);
    if (arg === 'outside-on') commands.setOutside(d, true);
    if (arg === 'outside-off') commands.setOutside(d, false);
    if (arg === 'string-lights') d.tonight.stringLights = !d.tonight.stringLights;
    if (arg === 'evening') {
      commands.setOutside(d, true);
      d.tonight.stringLights = true;
      toast('toast.evening');
    }
  },
  // Live it is a command (sendCommand); the demo has nothing to change.
  'ha-scene': (id) => toast(startedToast(id)),
  'ev-period'(arg) {
    if (EV_PERIODS.includes(arg)) s.evPeriod = arg;
  },
  'cost-span'(arg) {
    if (!COST_PERIODS.includes(arg)) return;
    s.costSpan = arg;
    s.costBar = null;
    savePrefs();
    loadCosts();
  },
  /** One day or month of the bars, by its place; the same one again, or none, leaves it. */
  'cost-bar'(arg) {
    const i = arg === '' ? null : Number(arg);
    s.costBar = Number.isInteger(i) && i !== s.costBar ? i : null;
  },

  // ----- Card layout -----
  'edit-layout'() {
    s.edit = !s.edit;
    // On a phone this is the only way into editing the floors, so it is the way out as well.
    if (!s.edit && s.layout === 'phone') [s.planEdit, s.houseEdit] = [false, false];
  },
  'card-move'(id, dir) {
    if (edit.moveCard(cfg, s.view, id, dir, s.view === 'home' && planBeside(s.layout))) commit();
  },
  'card-hide'(id) {
    if (edit.hideCard(cfg, s.view, id)) commit();
  },
  'card-show'(id) {
    if (edit.showCard(cfg, s.view, id)) commit();
  },
  /** Switch an optional card on or off from the settings, whatever screen is open. */
  'card-toggle'(id) {
    const view = Object.keys(CARDS).find((v) => CARDS[v].includes(id));
    if (!view) return;
    if (!edit.hideCard(cfg, view, id)) edit.showCard(cfg, view, id);
    commit();
  },
  'layout-reset'() {
    if (!confirmed('layout')) return;
    edit.resetCards(cfg, d);
    commit();
    toast('toast.layoutReset');
  },

  // ----- Floors and rooms -----
  'plan-edit'() {
    s.planEdit = !s.planEdit;
    s.floor = shownFloor(d, s.floor).id; // stays on this floor while floors and rooms move
    // The editor is below the floor plan: bring it into view, and the plan back afterwards.
    scrollNext = s.planEdit ? '.editor' : '.plan';
  },
  'plan-pick'(id) {
    s.planItem = s.planItem === id ? null : id;
    s.planLamp = null;
  },
  /** A lamp of the chosen room: gets a place where its light shows now, or is chosen to move. */
  'lamp-pick'(id) {
    const room = d.rooms[s.planItem];
    if (!room || !room.lights.includes(id)) return;
    const hung = Boolean(((cfg.rooms[s.planItem] || {}).lamps || {})[id]);
    s.planLamp = hung && s.planLamp === id ? null : id;
    if (!hung && edit.placeLamp(cfg, s.planItem, id, [(room.lights.indexOf(id) + 1) / (room.lights.length + 1), 0.78])) commit();
  },
  'lamp-step'(id, dir) {
    const at = ((cfg.rooms[s.planItem] || {}).lamps || {})[id];
    const item = at && planItems(cfg, d, cfg.floors.find((fl) => fl.rooms.includes(s.planItem))).find((x) => x.id === s.planItem);
    const to = item && lampStepped(at, item.pos, dir);
    if (to && edit.placeLamp(cfg, s.planItem, id, to)) commit();
  },
  'lamp-off'(id) {
    if (!edit.placeLamp(cfg, s.planItem, id, null)) return;
    s.planLamp = null;
    commit();
  },
  'plan-step'(id, step) {
    if (edit.stepItem(cfg, d, id, step)) commit();
  },
  'part-add'(floorId, kind) {
    const id = edit.addPart(cfg, d, floorId, kind);
    if (!id) return toast('toast.noSpace');
    s.planItem = id;
    commit();
  },
  'part-remove'(id) {
    if (edit.removePart(cfg, id)) commit();
  },
  'plan-auto'(floorId) {
    if (!confirmed(`plan-auto:${floorId}`)) return true;
    if (edit.autoPlan(cfg, d, floorId)) commit();
  },

  // ----- The house on the Energy screen -----
  'house-edit'() {
    s.houseEdit = !s.houseEdit;
    scrollNext = s.houseEdit ? '.house-editor' : '.hero';
  },
  house(key, value) {
    if (edit.setHouse(cfg, key, value)) commit();
  },
  'house-step'(id, step) {
    if (edit.stepHouseItem(cfg, id, step)) commit();
  },
  'house-add'(_, kind) {
    const id = edit.addHouseItem(cfg, kind);
    if (!id) return toast('toast.noSpace');
    s.planItem = id;
    commit();
  },
  'house-remove'(id) {
    if (edit.removeHouseItem(cfg, id)) commit();
  },
  'house-auto'() {
    if (!confirmed('house-auto:house')) return true;
    if (edit.autoHouse(cfg)) commit();
  },
  'floor-add'() {
    const id = edit.addFloor(cfg, i18n.tx('edit.newFloor'));
    if (!id) return;
    commit();
    s.floor = id;
    focusNext = `floor-label:${id}`;
  },
  'floor-move'(id, dir) {
    if (edit.moveFloor(cfg, id, dir)) commit();
  },
  'floor-remove'(id) {
    if (edit.removeFloor(cfg, id)) commit();
    else toast(cfg.floors.length < 2 ? 'toast.lastFloor' : 'toast.floorNotEmpty');
  },
  'room-add'(floorId) {
    const id = edit.addRoom(cfg, floorId, i18n.tx('edit.newRoom'));
    if (!id) return true;
    commit();
    focusNext = `room-label:${id}`;
    return go(`#/home/${id}/config`);
  },
  'room-move'(id, dir) {
    if (edit.moveRoom(cfg, id, dir)) commit();
  },
  'room-config': (id) => (d.rooms[id] ? go(roomHash(id, '/config')) : true),
  'room-back': (id) => go(roomHash(id)),
  'room-remove'(id) {
    if (!confirmed(`room:${id}`)) return true;
    edit.removeRoom(cfg, id);
    commit();
    toast('toast.roomRemoved');
    return go(`#/${s.view}`);
  },
  'area-unlink'(roomId, areaId) {
    if (edit.unlinkArea(cfg, roomId, areaId)) commit();
  },
  'entity-toggle'(roomId, entityId) {
    if (edit.toggleEntity(cfg, roomId, entityId)) commit();
  },
  // Locking is one tap; unlocking needs a second, the entity may keep the house running.
  'entity-readonly'(entityId) {
    const on = entityOption(cfg, entityId, 'readOnly');
    if (on && !confirmed(`ro:${entityId}`)) return;
    if (edit.setEntityOption(cfg, entityId, 'readOnly', !on)) commit();
  },
  // Showing a camera to guests needs a second tap; hiding it again is one.
  'entity-guest'(entityId) {
    const on = entityOption(cfg, entityId, 'guest');
    if (!on && !confirmed(`guest:${entityId}`)) return;
    if (edit.setEntityOption(cfg, entityId, 'guest', !on)) commit();
  },
  // Enabling a switch for commands needs a second tap; disabling is one. A scene or script asks when it is started, and a helper is chosen for this alone.
  'entity-commands'(entityId) {
    const on = entityOption(cfg, entityId, 'commands');
    if (!on && !(d.scenes && d.scenes[entityId]) && !entityId.startsWith('input_boolean.') && !confirmed(`cmd:${entityId}`)) return;
    if (edit.setEntityOption(cfg, entityId, 'commands', !on)) commit();
  },
  'cal-week'(dir) {
    s.calWeek = dir === 'today' ? 0 : Math.max(-1, Math.min(4, (s.calWeek || 0) + (dir === 'next' ? 1 : -1)));
    loadWeek();
  },
  'cal-toggle'(id) {
    // The backend reads the household's saved choice, so the week loads once it is saved.
    if (edit.toggleCalendar(cfg, id)) Promise.resolve(commit()).then(loadWeek);
  },
  'start-view'(view) {
    if (!START_VIEWS.includes(view)) return;
    s.start = view;
    savePrefs();
  },
  'start-back'() {
    s.back = !goesBack(s);
    savePrefs();
  },
  /** Turned on, it sounds at once: then somebody hears that this device can. */
  'ring-sound'() {
    s.ringSound = !ringsAloud(s);
    savePrefs();
    if (!s.ringSound) return;
    openSound();
    dingDong();
  },
  'type-size'(size) {
    if (!TYPE_SIZES.includes(size)) return;
    s.type = size;
    savePrefs();
  },
  'night-choice'(choice) {
    if (!NIGHT_CHOICES.includes(choice)) return;
    s.night = choice;
    savePrefs();
  },
  'machine-remove'(id) {
    if (edit.removeMachine(cfg, (d.machines || []).map((m) => m.id), id)) commit();
  },
  'machine-auto'() {
    if (edit.autoMachines(cfg)) commit();
  },
  'parcels-toggle'() {
    if (edit.toggleParcels(cfg)) commit();
  },
  'attn-all'() {
    s.attnAll = !s.attnAll;
  },
  'attn-quiet'(id) {
    if (edit.setEntityOption(cfg, id, 'quiet', !entityOption(cfg, id, 'quiet'))) commit();
  },
  'cal-color'(id, color) {
    if (edit.setCalendarColor(cfg, id, color)) commit();
  },
  'person-toggle'(id) {
    if (edit.togglePerson(cfg, id)) commit();
  },
  'entity-ignore'(entityId) {
    if (edit.setEntityOption(cfg, entityId, 'ignoreOffline', !entityOption(cfg, entityId, 'ignoreOffline'))) commit();
  },
  'entity-drop'(roomId, entityId) {
    if (edit.dropEntity(cfg, roomId, entityId)) commit();
  },

  // ----- Child lock (this device only) -----
  unlock() {
    if (!s.locked) return false;
    // A paired tablet set to unlock with its PIN: the backend's 6-digit unlock PIN.
    if (paired() && s.tablet && s.tablet.method === 'pin' && s.tablet.pins && s.tablet.pins.unlock) {
      s.pin6 = { mode: 'unlock', entry: '' };
      return true;
    }
    if (unlockMethod(s.lock) !== 'pin') {
      lockedHint();
      return false;
    }
    if (Date.now() < pinBlockedUntil) {
      toast('toast.pinWait');
      return false;
    }
    s.pinPad = true;
    s.pinEntry = '';
    s.pinWrong = false;
    return true;
  },
  'pin-digit'(digit) {
    if (!s.pinPad || !/^\d$/.test(digit)) return false;
    s.pinEntry += digit;
    s.pinWrong = false;
    if (s.pinEntry.length < PIN_LENGTH) return true;
    if (checkPin(s.lock, s.pinEntry)) {
      unlock();
      return false;
    }
    s.pinEntry = '';
    pinFails += 1;
    if (pinFails >= PIN_TRIES) {
      // Mashing the keys gets a pause, not endless tries.
      pinFails = 0;
      pinBlockedUntil = Date.now() + PIN_WAIT_MS;
      s.pinPad = false;
      toast('toast.pinWait');
    } else {
      s.pinWrong = true;
      toast('toast.pinWrong');
    }
    return true;
  },
  'pin-back'() {
    s.pinEntry = s.pinEntry.slice(0, -1);
  },
  'pin-cancel'() {
    s.pinPad = false;
    s.pinEntry = '';
  },

  // ----- Step 10: the household PIN on a tablet, a tablet's lock and rights, commands -----
  'household-pin'() {
    s.pin6 = { mode: 'household', entry: '' };
  },
  'household-close'() {
    api('POST', '/api/lock', { action: 'lock' }).then(loadTablet);
    return false;
  },
  'pin6-digit'(digit) {
    if (!s.pin6 || !/^\d$/.test(digit) || s.pin6.entry.length >= PIN6) return false;
    s.pin6.entry += digit;
    s.pin6.wrong = false;
    if (s.pin6.entry.length === PIN6) submitPin6();
    return true;
  },
  'pin6-back'() {
    if (s.pin6) s.pin6.entry = s.pin6.entry.slice(0, -1);
  },
  'pin6-cancel': closePin6,
  'tablet-open'(id) {
    s.tabletOpen = s.tabletOpen === id ? null : id;
    loadTablet();
  },
  'tablet-right'(id, key) {
    const tab = s.tablet && s.tablet.tablets && s.tablet.tablets[id];
    if (!tab || !TABLET_RIGHTS.includes(key)) return false;
    const rights = { ...tab.rights, [key]: !tab.rights[key] };
    tabletSave('PUT', '/api/tablet/rights', { device: id, rights }, { rights });
    return false;
  },
  /** Limiting it starts with every room, so nothing stops by surprise: a person takes out what it should not use. */
  'tablet-rooms'(id, where) {
    const tab = s.tablet && s.tablet.tablets && s.tablet.tablets[id];
    if (!tab || (where === 'some') === Array.isArray(tab.rooms)) return false;
    const rooms = where === 'some' ? Object.keys(d.rooms) : null;
    tabletSave('PUT', '/api/tablet/rooms', { device: id, rooms }, { rooms });
    return false;
  },
  'tablet-room'(id, room) {
    const tab = s.tablet && s.tablet.tablets && s.tablet.tablets[id];
    if (!tab || !Array.isArray(tab.rooms)) return false;
    const rooms = tab.rooms.includes(room) ? tab.rooms.filter((x) => x !== room) : [...tab.rooms, room];
    tabletSave('PUT', '/api/tablet/rooms', { device: id, rooms }, { rooms });
    return false;
  },
  'tablet-method'(id, method) {
    tabletSave('PUT', '/api/tablet/lock', { device: id, lock: { method } }, { method });
    return false;
  },
  'tablet-idle'(id, minutes) {
    tabletSave('PUT', '/api/tablet/lock', { device: id, lock: { idle: Number(minutes) } }, { idle: Number(minutes) });
    return false;
  },
  'tablet-pin'(id, which) {
    s.pin6 = { mode: 'set', device: id, which, entry: '' };
  },
  'tablet-pin-remove'(id, which) {
    tabletSave('PUT', '/api/tablet/pin', { device: id, which, pin: null });
    return false;
  },
  'tablet-lock'(id) {
    tabletSave('POST', '/api/lock', { action: 'lock', device: id });
    return false;
  },
  'commands-stop'() {
    tabletSave('POST', '/api/commands/stop', {});
    return false;
  },
  'commands-resume'() {
    tabletSave('POST', '/api/commands/resume', {});
    return false;
  },
  'sign-out-everywhere'() {
    api('POST', '/auth/logout-everywhere').then(({ status }) => ([204, 401].includes(status) ? leave() : toast('toast.signOutFailed')));
    return false;
  },
  'sign-in-again'() {
    window.location.assign('/auth/login');
    return false;
  },
  'lock-toggle'() {
    if (paired()) return; // the backend's lock, always on
    s.lock.enabled = !s.lock.enabled;
    saveDevice();
    resetIdle();
  },
  'lock-scope'(value) {
    if (!LOCK_SCOPES.includes(value)) return;
    s.lock.scope = value;
    saveDevice();
  },
  'lock-method'(value) {
    if (!LOCK_METHODS.includes(value)) return;
    s.lock.method = value;
    saveDevice();
  },
  'lock-idle'(value) {
    if (!LOCK_IDLE_MINUTES.includes(Number(value))) return;
    s.lock.idle = Number(value);
    saveDevice();
    resetIdle();
  },
  /** The PIN is readable while it is typed and saved by its button, so a typo locks nobody out. */
  'lock-pin-set'() {
    if (!isPin(s.pinNew)) {
      toast('toast.pinFormat');
      return false;
    }
    s.lock.pin = hashPin(s.pinNew);
    s.pinNew = '';
    saveDevice();
    toast('toast.pinSaved');
    return true;
  },
  'lock-now'() {
    if (!s.lock.enabled) return true;
    lockNow();
    return false;
  },

  // ----- Optional features, data sources, backup -----
  // ----- First-run setup -----
  /** From the settings to the floors and rooms editor on the home screen. */
  'rooms-edit'() {
    s.planEdit = true;
    s.floor = shownFloor(d, s.floor).id;
    scrollNext = '.editor';
    return go('#/home');
  },
  'onboard-back': () => moveStep(s.onboard, 'back'),
  'onboard-next'() {
    if (!isLastStep(s.onboard)) {
      moveStep(s.onboard, 'next');
      return;
    }
    if (!deviceOnly(s.onboard)) applyOnboarding(cfg, s.onboard);
    actions['onboard-skip']();
  },
  /** Leave the setup. What was chosen so far stays; everything is in the settings too. */
  'onboard-skip'() {
    // The device steps change only this device; the household's configuration is not saved again.
    const household = !deviceOnly(s.onboard);
    s.onboard = null;
    saveSetup('done');
    if (household) commit();
    if (paired()) loadTablet();
    toast('toast.setupDone');
  },
  // The next two are designs of what the backend will do. Nothing is contacted.
  'access-connect'() {
    s.access.connected = true;
    saveSetup();
  },
  'access-signin'(mode) {
    if (!SIGNIN_MODES.includes(mode)) return;
    s.access.signin = mode;
    saveSetup();
  },
  'sign-out'() {
    // The backend ends the session; the page it sends to has no dashboard data.
    window.fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' })
      .then((res) => (res.ok || res.status === 401 ? leave() : toast('toast.signOutFailed')))
      .catch(() => toast('toast.signOutFailed'));
    return false;
  },
  'device-approve'() {
    const code = s.pairForm.code.trim();
    const name = s.pairForm.name.trim();
    if (!code || !name) {
      toast('toast.pairMissing');
      return false;
    }
    // The code proves you are at the tablet; this is the last look at what is let in.
    if (!window.confirm(i18n.tx('devices.confirm', { name }))) return false;
    window.fetch('/api/devices/approve', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name }),
    }).then((res) => {
      if (res.ok) {
        s.pairForm = { code: '', name: '' };
        toast('toast.paired', { name });
        // The tablet collects its session on its next poll, a few seconds later.
        window.setTimeout(loadDevices, 4000);
        render();
      } else {
        toast({ 403: 'devices.recent', 404: 'toast.pairWrongCode', 429: 'toast.pairTooMany' }[res.status] || 'toast.pairFailed');
        if (res.status === 403) loadTablet(); // shows how to sign in again
      }
    }).catch(() => toast('toast.pairFailed'));
    return false;
  },
  // After a break-in: every paired device out at once; each wipes itself when it next reaches the backend.
  'devices-revoke-all'() {
    const list = s.devices || [];
    if (!list.length || !confirmed('devices-all')) return;
    Promise.all(list.map((d) => window.fetch(`/api/devices/${encodeURIComponent(d.id)}`, { method: 'DELETE', credentials: 'same-origin' }).then((res) => res.ok).catch(() => false)))
      .then((oks) => {
        toast(oks.every(Boolean) ? 'toast.devicesRemoved' : 'toast.pairFailed', { n: oks.filter(Boolean).length });
        loadDevices();
      });
  },
  'device-rename'(id) {
    const device = (s.devices || []).find((d) => d.id === id);
    if (!device) return false;
    const typed = window.prompt(i18n.tx('devices.renamePrompt'), device.name);
    const name = typed === null ? '' : typed.trim().slice(0, 40);
    if (!name || name === device.name) return false;
    window.fetch(`/api/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    }).then((res) => {
      toast(res.ok ? 'toast.deviceRenamed' : 'toast.pairFailed', { name });
      loadDevices();
    }).catch(() => toast('toast.pairFailed'));
    return false;
  },
  'device-revoke'(id) {
    const device = (s.devices || []).find((d) => d.id === id);
    if (!device || !window.confirm(i18n.tx('devices.confirmRemove', { name: device.name }))) return false;
    window.fetch(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' })
      .then((res) => {
        toast(res.ok ? 'toast.deviceRemoved' : 'toast.pairFailed', { name: device.name });
        loadDevices();
      })
      .catch(() => toast('toast.pairFailed'));
    return false;
  },
  'onboard-room'(roomId) {
    if (d.rooms[roomId]) toggleRoom(s.onboard, roomId);
  },
  'ev-stat'(slot) {
    if (edit.toggleEvStat(cfg, slot)) commit();
  },
  'net-source'(src) {
    if (edit.toggleNetSource(cfg, src)) commit();
  },
  'config-export'() {
    exportConfig();
    return false;
  },
  'config-reset'() {
    if (!confirmed('config')) return;
    cfg = defaultConfig(d);
    commit();
    toast('toast.configReset');
  },
  /** An earlier version of the household's settings; what it replaces becomes an earlier version itself. */
  'config-back'(arg) {
    const revision = Number(arg);
    if (!confirmed(`earlier:${revision}`)) return;
    s.confirm = null;
    api('POST', '/api/config/history', { revision, current: sync.revision() }).then(({ status, body }) => {
      if (status === 200 && body && body.config) sync.take(body);
      else if (status === 409) syncConfig();
      toast({ 200: 'toast.configBack', 409: 'toast.configNewer' }[status] || 'toast.configNotSaved');
      loadEarlier();
    });
  },
};

// Text fields and selects of the editors. Each runs when the value is committed.
/** The card that now follows this one in the household's order. */
const afterCard = (id) => cfg.cards.home[cfg.cards.home.indexOf(id) + 1] || null;
/** With one column beside the floor plan, a card that changes sides takes that column along. */
function placeHomeCard(id, place, before) {
  const sides = ['left', 'right'];
  const along = planBeside(s.layout) && !s.roomy && sides.includes(place) ? cfg.cards.home.filter((o) => o !== id && sides.includes(homePlace(cfg, o))) : [];
  const moved = along.map((o) => edit.placeCard(cfg, 'home', o, place, afterCard(o)));
  return edit.placeCard(cfg, 'home', id, place, before) || moved.some(Boolean);
}
const inputs = {
  'floor-label'(id, value) {
    const def = d.floorDefs[id];
    const builtIn = def && value.trim() === i18n.tx(def.nameKey);
    if (!edit.renameFloor(cfg, d, id, builtIn ? '' : value)) toast('toast.nameRequired');
    commit();
  },
  'room-label'(id, value) {
    const def = d.roomDefs[id];
    const builtIn = def && value.trim() === i18n.tx(def.nameKey);
    if (!edit.renameRoom(cfg, d, id, builtIn ? '' : value)) toast('toast.nameRequired');
    commit();
  },
  'room-floor'(id, floorId) {
    if (edit.setRoomFloor(cfg, id, floorId)) commit();
  },
  'room-look'(id, look) {
    if (edit.setLook(cfg, id, look)) commit();
  },
  // The part is now that room: it stays chosen, and the focus goes to it.
  'part-link'(partId, areaId) {
    const area = d.ha.areas[areaId];
    const linked = area && edit.linkPart(cfg, d, partId, areaId, i18n.tx(area.nameKey));
    if (!linked) return;
    s.planItem = linked.id;
    const taken = linked.taken && roomNameRaw({ d, tx: i18n.tx }, linked.taken);
    commit();
    toast(taken ? 'toast.partTaken' : linked.from ? 'toast.partMoved' : 'toast.partLinked', { name: taken || '' });
    focusNext = `plan-pick:${linked.id}:`;
  },
  'house-room'(id, roomId) {
    if (edit.linkHouseItem(cfg, id, roomId)) commit();
  },
  'part-label'(id, value) {
    if (edit.renamePart(cfg, id, value)) commit();
  },
  'house-label'(id, value) {
    if (edit.renameHouseItem(cfg, id, value)) commit();
  },
  'card-place'(id, place) {
    if (placeHomeCard(id, place, afterCard(id))) commit();
  },
  // The focus goes to what was just added, not back to the picker.
  'area-pick'(roomId, areaId) {
    if (!areaId || !edit.linkArea(cfg, roomId, areaId)) return;
    commit();
    focusNext = `area-unlink:${roomId}:${areaId}`;
  },
  'entity-pick'(roomId, entityId) {
    if (!entityId || !edit.includeEntity(cfg, roomId, entityId)) return;
    commit();
    focusNext = `entity-drop:${roomId}:${entityId}`;
  },
  'machine-add'(_, id) {
    if (edit.addMachine(cfg, (d.machines || []).map((m) => m.id), id)) commit();
  },
  bell(_, value) {
    if (edit.setBell(cfg, value, d.bellChoices || [])) commit();
  },
  'bell-camera'(_, value) {
    if (edit.setBellCamera(cfg, value)) commit();
  },
  'waste-calendar'(_, value) {
    // The backend reads the household's saved choice, so the days load once it is saved.
    if (edit.setWaste(cfg, value || null)) Promise.resolve(commit()).then(loadWaste);
  },
  'energy-map'(slot, value) {
    if (edit.setEnergyEntity(cfg, slot, value)) commit();
  },
  'cost-from'(key, value) {
    const m = (d.money || {})[value];
    if (edit.setCostSource(cfg, key, value, m ? periodIn(m.name) || periodIn(value) : null)) commit();
  },
  'cost-amount'(key, value) {
    if (edit.setCostAmount(cfg, key, value)) commit();
    else toast('toast.noAmount');
  },
  'cost-per'(key, per) {
    if (edit.setCostPeriod(cfg, key, per)) commit();
  },
  'ev-map'(slot, entityId) {
    if (edit.setEvEntity(cfg, slot, entityId)) commit();
  },
  'speakers-name'(id, value) {
    const p = d.speakers[id];
    const builtIn = p && value.trim() === i18n.tx(p.nameKey);
    if (edit.renamePlayer(cfg, id, builtIn ? '' : value)) commit();
  },
  'speakers-preferred'(arg, id) {
    if (edit.setPreferredPlayer(cfg, id)) commit();
  },
  'fav-on'(arg, id) {
    s.favOn = id;
    savePrefs();
  },
};

// How long the screen takes to answer a tap. One that goes to another screen is answered after its hashchange.
let tapAt = null;
root.addEventListener('click', (event) => {
  if (!event.target.closest('[data-action], a[href^="#"]')) return;
  const [from, hash] = [event.timeStamp, window.location.hash];
  const link = event.target.closest('a[href^="#"]');
  tapAt = from;
  if (link && link.getAttribute('href') !== hash) return;
  afterPaint((at) => {
    if (tapAt !== from || window.location.hash !== hash) return;
    tapAt = null;
    timing.tapped(at - from);
  });
}, true);
window.addEventListener('hashchange', () => {
  const from = tapAt;
  tapAt = null;
  if (from !== null && window.performance.now() - from < 5000) afterPaint((at) => timing.tapped(at - from)); // older: the back button, not this tap
});

function tapped(event) {
  const el = event.target.closest('[data-action]');
  const hadMenu = Boolean(s.menu);
  const hadConfirm = s.confirm;
  if (hadMenu && !event.target.closest('[data-menu-root]')) s.menu = null;
  if (!el) {
    if (hadMenu && !s.menu) render();
    return;
  }
  const name = el.getAttribute('data-action');
  const fn = actions[name];
  if (!fn) return;
  const armed = cmdConfirm; // any tap uses up an asked confirmation; only the same tap sends it
  cmdConfirm = null;
  if (isBlocked(s.lock, s.locked, name)) {
    lockedHint();
    return;
  }
  // A read-only entity is never switched, whatever asked for it (room settings).
  if (['light', 'control'].includes(actionKind(name)) && readOnlyEntity(d, el.getAttribute('data-arg') || '')) {
    toast('toast.readOnlyEntity');
    render();
    return;
  }
  if (liveControl(name)) {
    if (name === 'fav') s.musicSel = el.getAttribute('data-val'); // the card shows it once it plays
    sendCommand(name, el.getAttribute('data-arg') || '', el.getAttribute('data-val') || '', armed);
    render();
    return;
  }
  const [arg, val] = [el.getAttribute('data-arg') || '', el.getAttribute('data-val') || ''];
  const back = ['light', 'control'].includes(actionKind(name)) ? undoOf(tapCommand(name, arg, val, d), d) : [];
  const result = fn(arg, val, el);
  if (back.length) toast('toast.done', null, back);
  if (hadConfirm && s.confirm === hadConfirm) s.confirm = null; // any other tap disarms a pending confirmation
  if (result !== false) render();
}
root.addEventListener('click', tapped);
toastEl.addEventListener('click', tapped);
ringEl.addEventListener('click', tapped);

// Range inputs update only the parts that change, so a drag is never interrupted.
// The fields of a form (TYPED) are kept as they are typed and never re-rendered on their
// own: a render on blur would move the focus while the next field is typed in.
const TYPED = { 'pair-code': ['pairForm', 'code'], 'pair-name': ['pairForm', 'name'], 'fav-name': ['favForm', 'name'], 'fav-url': ['favForm', 'url'], 'timer-name': ['timerForm', 'name'] };

root.addEventListener('input', (event) => {
  const el = event.target;
  const kind = el.getAttribute && el.getAttribute('data-input');
  if (TYPED[kind]) {
    const [form, key] = TYPED[kind];
    s[form][key] = el.value;
    return;
  }
  if (kind === 'lock-pin') {
    s.pinNew = el.value;
    return;
  }
  if (kind && isBlocked(s.lock, s.locked, kind)) {
    render(); // puts the slider back where it was
    lockedHint();
    return;
  }
  // Live: the slider moves while it is dragged, the command goes when it is let go (change).
  if (kind && liveControl(kind) && !toCommand(kind, el.getAttribute('data-arg') || '', el.value, d)) {
    render();
    toast('toast.cmdNotYet');
    return;
  }
  if (kind === 'volume') {
    const id = el.getAttribute('data-arg');
    musicCommands.setVolume(d, cfg, id, el.value);
    root.querySelectorAll(`[data-bind="volume:${id}"]`).forEach((out) => { out.textContent = i18n.num(Math.round(Number(el.value))); });
  }
  if (kind === 'dim') {
    const id = el.getAttribute('data-arg');
    commands.dimLight(d, id, el.value);
    const out = root.querySelector(`[data-bind="dim:${id}"]`);
    if (out) out.textContent = ` · ${i18n.pct(Number(el.value))}`;
    el.setAttribute('aria-valuetext', i18n.pct(Number(el.value)));
  }
  if (kind === 'climate-target') {
    const id = el.getAttribute('data-arg');
    commands.setTarget(d, id, el.value);
    const c = context(s, d, i18n, cfg);
    const visual = root.querySelector(`[data-bind="climate-visual:${id}"]`);
    const status = root.querySelector(`[data-bind="climate-status:${id}"]`);
    if (visual) visual.innerHTML = climateVisual(c, id);
    if (status) status.innerHTML = climateStatus(c, d.climate[id]); // already escaped by t()
    el.setAttribute('aria-valuetext', i18n.temp(d.climate[id].target));
  }
});

root.addEventListener('change', (event) => {
  const el = event.target;
  const kind = el.getAttribute && el.getAttribute('data-input');
  if (kind && isBlocked(s.lock, s.locked, kind)) {
    render();
    return;
  }
  if (kind && liveControl(kind) && toCommand(kind, el.getAttribute('data-arg') || '', el.value, d)) {
    cmdConfirm = null;
    sendCommand(kind, el.getAttribute('data-arg') || '', el.value, null);
  }
  if (['climate-target', 'volume', 'dim'].includes(kind)) render(); // a group's volume can move the speakers in it
  if (kind === 'config-import') importConfig(el.files && el.files[0]);
  if (TYPED[kind]) return;
  if (!inputs[kind]) return;
  // Putting the focus back on a select after a render makes iOS open its picker
  // again. A select gives up the focus once it has changed.
  if (el.tagName === 'SELECT') el.blur();
  inputs[kind](el.getAttribute('data-arg') || '', el.value);
  render();
});

// Dragging in the editors (drag.js). A drop that changes something is stored like any other edit.
enableDrag(root, {
  card(id, place, before) {
    if (!s.edit || s.locked) return; // locked while it was being dragged
    if (!(place ? placeHomeCard(id, place, before) : edit.placeCard(cfg, s.view, id, place, before))) return;
    commit();
    render();
  },
  planFree: (id, pos) => planFree(cfg, d, id, pos),
  lamp(id, at) {
    if (!s.planEdit || s.locked || !edit.placeLamp(cfg, s.planItem, id, at)) return false;
    s.planLamp = id;
    commit();
    render();
    return true;
  },
  plan(id, pos) {
    if (!(s.planEdit || s.houseEdit) || s.locked) return false;
    s.planItem = id;
    if (!edit.placeHouseItem(cfg, id, pos) && !edit.placeItem(cfg, d, id, pos)) return false;
    commit();
    render();
    return true;
  },
});

// Hold to unlock, by touch, mouse or keyboard. Letting go early cancels it.
const holdButton = (event) => (event.target.closest ? event.target.closest('[data-hold="unlock"]') : null);
root.addEventListener('pointerdown', activePing, { passive: true });

// Camera snapshots: a new one every few seconds while one is on screen and the page is visible.
// The backend fetches at most one per camera every 4 seconds, however many tablets look.
const CAMERA_REFRESH_MS = 5000;
window.setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  const images = document.querySelectorAll('img[data-cam]');
  if (!images.length) return;
  s.camTick += 1;
  images.forEach((img) => { img.src = img.src.replace(/([?&]t=)\d+/, `$1${s.camTick}`); });
}, CAMERA_REFRESH_MS);
// A person's picture or a cover that does not come (Home Assistant restarts) leaves the icon until it does.
const PICTURE_RETRY_MS = 60_000;
function pictureGone(src) {
  if (s.picturesGone.includes(src)) return;
  s.picturesGone = [...s.picturesGone, src];
  renderSoon();
  window.setTimeout(() => {
    s.picturesGone = s.picturesGone.filter((other) => other !== src);
    renderSoon();
  }, PICTURE_RETRY_MS);
}
// A snapshot that fails (camera off, private again) shows "camera off" instead of a broken image.
document.addEventListener('error', (event) => {
  const img = event.target;
  if (img && img.matches && img.matches('img[data-cam]')) img.parentNode.classList.add('is-off');
  if (img && img.matches && img.matches('.avatar img, .cover img')) pictureGone(img.getAttribute('src'));
}, true);
document.addEventListener('load', (event) => {
  const img = event.target;
  if (img && img.matches && img.matches('img[data-cam]')) img.parentNode.classList.remove('is-off');
}, true);
root.addEventListener('pointerdown', (event) => {
  const button = holdButton(event);
  if (button) startHold(button);
});
['pointerup', 'pointercancel', 'pointerout'].forEach((type) => root.addEventListener(type, (event) => {
  if (holdTimer && (type !== 'pointerout' || holdButton(event))) endHold();
}));
root.addEventListener('keyup', endHold);
document.addEventListener('pointerdown', () => {
  if (resting) return;
  resetIdle();
  document.documentElement.classList.remove('is-night'); // a page that starts dark (boot.js) and has no house to show yet
}, true);
// A browser plays nothing before somebody touched the page: on a device that rings aloud every touch opens the way.
['touchend', 'click'].forEach((type) => document.addEventListener(type, () => { if (ringsAloud(s)) openSound(); }, { capture: true, passive: true }));
// The focus ring is for the keyboard: a touch hides it, a key brings it back (typing in a text field does not).
document.addEventListener('pointerdown', () => document.documentElement.classList.add('by-touch'), true);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' || event.target.tagName !== 'INPUT') document.documentElement.classList.remove('by-touch');
}, true);

document.addEventListener('keydown', (event) => {
  resetIdle();
  if (resting) {
    event.preventDefault();
    wake();
    return;
  }
  const open = sheetKey();
  if ((event.key === 'Enter' || event.key === ' ') && !event.repeat && holdButton(event)) startHold(holdButton(event));
  if (ring || readyShown) {
    if (event.key === 'Escape') {
      if (ring) closeRing(true);
      else actions['timer-ok']();
    }
    return;
  }
  const pad = s.pin6 ? 'pin6' : (s.pinPad ? 'pin' : null);
  if (pad && (/^\d$/.test(event.key) || event.key === 'Backspace')) {
    if (actions[event.key === 'Backspace' ? `${pad}-back` : `${pad}-digit`](event.key) !== false) render();
    return;
  }
  if (event.key === 'Escape') {
    if (s.menu) {
      s.menu = null;
      render();
    } else if (pad) {
      actions[`${pad}-cancel`]();
      render();
    } else if (open) {
      actions['close-sheet']();
    }
    return;
  }
  if (event.key === 'Enter' && event.target.matches && event.target.matches('input[type="text"]')) {
    event.target.blur(); // commits the value through the change event
    if (event.target.getAttribute('data-input') === 'lock-pin' && actions['lock-pin-set']() !== false) render();
    return;
  }
  if (event.key !== 'Tab' || !open) return;
  const sheet = root.querySelector('.sheet');
  const undo = s.undo && toastEl.querySelector('.toast-btn'); // over the sheet: the last stop of it
  const items = sheet ? [...sheet.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select'), ...(undo ? [undo] : [])] : [];
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (undo && !event.shiftKey && document.activeElement === items[items.length - 2]) {
    event.preventDefault();
    undo.focus();
  } else if (!sheet.contains(document.activeElement) && document.activeElement !== undo) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

window.addEventListener('hashchange', () => {
  const before = s.view;
  route();
  if (s.view !== before) window.scrollTo(0, 0); // before the render, which may bring something into view
  render();
});

let resizeTimer = 0;
window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    const layout = currentLayout();
    if (layout !== s.layout || roomyNow() !== s.roomy) {
      s.layout = layout;
      s.roomy = roomyNow();
      render();
    } else {
      measure();
    }
  }, 120);
});

// ----- Pull a sheet down to close it (plan 2.15). -----
// Only a sheet whose backdrop closes it can be pulled: the setup, the PIN pad
// and a sheet with an armed confirmation cannot. A pull that starts in
// content scrolled down scrolls it; at the top, pulling further moves the sheet.
const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

function pullStart(target, y) {
  const sheetEl = target.closest && target.closest('.sheet');
  if (!sheetEl || s.confirm || s.pinPad || s.onboard) return;
  if (!root.querySelector('.sheet-backdrop[data-action="close-sheet"]')) return;
  if (target.closest('input, select, textarea, label')) return;
  if (sheetEl.scrollTop > 0) return;
  pull = { el: sheetEl, backdrop: root.querySelector('.sheet-backdrop'), y0: y, dy: 0, active: false, lastY: y, lastT: Date.now(), moved: 0, ms: 0 };
}

/** Returns true when the sheet follows, so the caller can stop the page from scrolling. */
function pullMove(y) {
  if (!pull) return false;
  const dy = y - pull.y0;
  if (!pull.active) {
    if (dy < -PULL_START_PX || pull.el.scrollTop > 0) {
      pull = null; // a scroll up, or content that scrolled: not a pull
      return false;
    }
    if (dy < PULL_START_PX) return false;
    pull.active = true;
    pull.el.classList.add('is-pulling');
  }
  const now = Date.now();
  pull.moved = y - pull.lastY;
  pull.ms = now - pull.lastT;
  pull.lastY = y;
  pull.lastT = now;
  pull.dy = dy;
  pull.el.style.setProperty('--pull', `${pullOffset(dy)}px`);
  if (pull.backdrop) pull.backdrop.style.opacity = String(Math.max(0.2, 1 - pullOffset(dy) / pull.el.offsetHeight));
  return true;
}

function pullEnd() {
  if (!pull) return;
  const p = pull;
  pull = null;
  if (!p.active) return;
  const close = pullCloses({ dy: p.dy, ms: p.ms, moved: p.moved, height: p.el.offsetHeight });
  p.el.classList.remove('is-pulling');
  const done = () => {
    if (close) actions['close-sheet']();
    render();
  };
  // A click that ends a pull is not a tap on what was under the finger.
  suppressClick = true;
  window.setTimeout(() => { suppressClick = false; }, 300);
  if (reducedMotion()) return done();
  p.el.classList.add(close ? 'is-leaving' : 'is-returning');
  p.el.style.setProperty('--pull', close ? '100%' : '0px');
  if (p.backdrop) p.backdrop.style.opacity = close ? '0' : '';
  window.setTimeout(done, 200);
  return undefined;
}

root.addEventListener('touchstart', (event) => {
  touching = true;
  if (event.touches.length === 1) pullStart(event.target, event.touches[0].clientY);
}, { passive: true });
const untouched = (event) => {
  touching = event.touches.length > 0;
  releasedAt = Date.now();
};
root.addEventListener('touchend', untouched, { passive: true });
root.addEventListener('touchcancel', untouched, { passive: true });
// A field that gets the focus or is typed in holds background renders back (quietIn).
const edited = (event) => { if (isField(event.target)) editedAt = Date.now(); };
root.addEventListener('focusin', edited);
root.addEventListener('input', edited);
// Scroll does not bubble: capture it for the sheets, and listen on the window for the page.
const scrolled = () => { scrolledAt = Date.now(); };
root.addEventListener('scroll', scrolled, { capture: true, passive: true });
window.addEventListener('scroll', scrolled, { passive: true });
root.addEventListener('touchmove', (event) => {
  if (pullMove(event.touches[0].clientY)) event.preventDefault();
}, { passive: false });
root.addEventListener('touchend', pullEnd);
root.addEventListener('touchcancel', pullEnd);
root.addEventListener('mousedown', (event) => {
  pressedAt = Date.now();
  if (event.button === 0) pullStart(event.target, event.clientY);
});
window.addEventListener('mouseup', () => {
  if (!pressedAt) return;
  pressedAt = 0;
  releasedAt = Date.now();
});
window.addEventListener('mousemove', (event) => {
  if (pull && pullMove(event.clientY)) event.preventDefault();
});
window.addEventListener('mouseup', pullEnd);
root.addEventListener('click', (event) => {
  if (!suppressClick) return;
  event.stopPropagation();
  event.preventDefault();
}, true);

// ----- Live mode: Home Assistant through the backend, read-only. -----
// The dashboard waits for the first states before it shows anything, so demo
// data never appears as if it were the house, and a saved configuration is
// read against the real areas.
const liveState = { on: false, ready: false, registry: null, source: null, timer: 0, retry: 0, states: {}, energy: null, network: null };
// Not the ones that send commands of their own: several at once, or paced.
const SENDS_ITSELF = ['volume-step', 'leave-go', 'undo'];
const liveControl = (name) => liveState.on && ['light', 'control'].includes(actionKind(name)) && !SENDS_ITSELF.includes(name);

/** The sun for the automatic theme and the evening card. */
function setSun(state) {
  s.sun = sunFrom(state);
  Object.assign(d.tonight, sunTimes(state));
}

/**
 * Several commands for one tap (leaving, undo), a few at a time as the backend takes them. One that comes too soon
 * after the last to the same device is sent once more. `back`: what undoes them, offered when all went well.
 */
const AT_ONCE = 3;
async function doAll(cmds, back = []) {
  if (!liveState.on) {
    cmds.forEach((cmd) => pretend(d, cmd));
    toast('toast.done', null, back);
    render();
    return;
  }
  const send = (cmd, again = true) => api('POST', '/api/command', cmd).then(({ status, body }) => {
    if (status !== 429 || !again) return answerOf(status, body);
    return new Promise((done) => { window.setTimeout(done, 1200); }).then(() => send(cmd, false));
  });
  const answers = [];
  for (let i = 0; i < cmds.length && !answers.some((a) => a.locked); i += AT_ONCE) {
    answers.push(...await Promise.all(cmds.slice(i, i + AT_ONCE).map((cmd) => send(cmd))));
  }
  const wrong = answers.find((a) => a.toast);
  if (answers.some((a) => a.locked)) {
    loadTablet();
    lockedHint();
  } else if (wrong) toast(wrong.toast);
  else toast('toast.done', null, back);
  renderSoon();
}

// Step 10: a live control asks the backend (POST /api/command), which checks
// everything again and refuses while commands are off. Nothing is switched here:
// the new state comes back through the stream.
const startedToast = (id) => (isScript(id) ? 'toast.scriptStarted' : 'toast.sceneStarted');
let cmdConfirm = null; // { key, id, until }: the confirmation the backend asked for

const pace = createPacer();
function sendCommand(name, arg, val, armed) {
  const cmd = tapCommand(name, arg, val, d);
  if (!cmd || cmd === NOTHING) {
    toast(cmd ? 'toast.cmdNothing' : 'toast.cmdNotYet');
    return;
  }
  const key = JSON.stringify(cmd);
  const back = undoOf(cmd, d);
  const confirm = armed && armed.key === key && armed.until > Date.now() ? armed.id : null;
  const { temperature, brightness_pct: brightness, volume_level: volume } = cmd.params || {};
  const picked = temperature ?? brightness ?? (volume === undefined ? undefined : Math.round(volume * 100));
  const unpick = picked !== undefined && cmd.entity ? pickTarget(d, cmd.entity, picked) : null;
  const send = () => api('POST', '/api/command', confirm ? { ...cmd, confirm } : cmd).then(({ status, body }) => {
    const a = answerOf(status, body);
    if (unpick && (a.toast || a.locked)) unpick();
    // The stream can bring the new state just after the answer.
    else if (unpick) window.setTimeout(() => { unpick(); applyStates(d, liveState.states); renderSoon(); }, 1000);
    if (cmd.entity && (a.toast || a.locked || a.confirm)) timing.refused(cmd.entity);
    if (a.confirm) cmdConfirm = { key, id: a.confirm, until: Date.now() + a.expires * 1000 };
    if (a.toast || a.locked) applyStates(d, liveState.states); // undo a slider moved for nothing
    if (a.locked) {
      loadTablet();
      lockedHint();
    } else if (a.toast) toast(a.toast);
    else if (name === 'ha-scene') toast(startedToast(arg)); // nothing on the screen shows that it ran
    else if (back.length) toast('toast.done', null, back);
    renderSoon();
  });
  if (SLIDERS.includes(name)) {
    pace(cmd.entity, send);
    return;
  }
  if (cmd.entity) {
    pace.sent(cmd.entity);
    timing.sent(cmd.entity);
  }
  send();
}

// Why the screen is not live: the stream is gone ("stream"), or the backend lost Home Assistant ("ha").
// The title then says since when, instead of "live" (dataState). A short break, which the browser mends itself, says nothing.
const down = new Set();
let downTimer = 0;
const DOWN_AFTER_MS = 10_000;
/** `since`: when it went away, for what this page did not see itself (it was opened later). */
function setDown(why, on, since = null) {
  if (on) down.add(why);
  else down.delete(why);
  if (!down.size || since) {
    window.clearTimeout(downTimer);
    downTimer = 0;
  }
  if (since) {
    s.downAt = new Date(since);
  } else if (!down.size) {
    if (s.downAt && liveState.ready) renderSoon();
    s.downAt = null;
  } else if (!s.downAt && !downTimer) {
    const at = new Date();
    downTimer = window.setTimeout(() => {
      downTimer = 0;
      s.downAt = at;
      if (liveState.ready) renderSoon(); // before that there is only the waiting message
    }, DOWN_AFTER_MS);
  }
}

function liveMessage(key) {
  root.innerHTML = `<main class="boot-msg"><p>${i18n.t(key)}</p></main>`;
}

// What a step of taking in data leaves when it fails: nothing. The cards that need it say so; old values, or the
// demo's, would look like the house as it is.
const NO_ENERGY = { energy: null, utilities: null, used: null, costs: null, costOf: null, energySensors: {}, money: {} };
const NO_ROOMS = { floors: [], rooms: {} };

/** The energy screen from the live states and the backend's totals (energy-live.js). */
function liveEnergy() {
  attempt('data/energy', () => {
    const entities = (liveState.registry && liveState.registry.entities) || [];
    // By their full name: the registry often only has "Energy consumed", the same for every device.
    const names = Object.fromEntries(entities.map((e) => [e.id, nameOf(e, liveState.states[e.id])]));
    const devices = deviceNames(liveState.registry);
    Object.assign(d, buildEnergy(liveState.energy, liveState.states, cfg.energy.map, names, new Date(), devices));
    d.energySensors = energySensors(liveState.states, names);
    d.money = moneyEntities(liveState.states, names, Object.values((liveState.energy && liveState.energy.costs) || {}).flat());
  }, () => Object.assign(d, NO_ENERGY));
}

/** The machines, the parcels and the solar power that is left over. The demo has states of its own for them. */
function workOutHome() {
  const states = liveState.on ? liveState.states : d.demoStates;
  attempt('data/machines', () => { d.machines = machinesNow(states, cfg.machines); }, () => { d.machines = []; });
  attempt('data/parcels', () => { d.parcels = parcelsNow(states); }, () => { d.parcels = null; });
  attempt('data/helpers', () => { d.helpers = helpersNow(states, cfg.entities); }, () => { d.helpers = []; });
  d.bellStates = states; // the settings say which doorbell was found
  if (liveState.on) attempt('data/sun', () => { d.sunLeft = sunLeft(d.sunLeft, d.energy || {}); }, () => { d.sunLeft = null; });
}

/** Everything the screen shows, worked out again from the house, its configuration and what came in. Each step on its own (attempt.js). */
function workOut() {
  const at = new Date();
  d.now = { h: at.getHours(), m: at.getMinutes() };
  attempt('data/motion', () => ageMotion(d));
  attempt('data/rooms', () => applyConfig(d, cfg), () => Object.assign(d, NO_ROOMS));
  liveEnergy();
  workOutHome();
  if (liveState.network) attempt('data/network', () => { d.network = buildNetworkLive(liveState.network); }, () => { d.network = null; });
}

/** Today's totals, every 5 minutes (Home Assistant writes statistics every 5 minutes). */
function loadEnergy() {
  ask('/api/ha/energy', (snap) => { // 503, asked again soon: the backend has just started and has no totals yet
    if (!snap) return false;
    liveState.energy = snap;
    if (liveState.ready) liveSchedule();
    return true;
  });
}

/** What the days and months before cost, for the bars on the costs card, while the energy screen shows. */
function loadCosts() {
  if (!liveState.on || s.view !== 'energy') return;
  const span = s.costSpan;
  ask(`/api/ha/costs?span=${span}`, (body) => {
    if (!body || body.span !== span) return false;
    d.costHistory = { ...d.costHistory, ...body };
    renderSoon();
    return true;
  }, 'costs');
}

/** The calendars Home Assistant has, for the settings (live only; the demo has its own). */
function loadCalendars() {
  if (privateWaits()) return; // a tablet without its household window would only get 403 (step 10)
  ask('/api/ha/calendars', (body) => {
    if (!body || !Array.isArray(body.calendars)) return false;
    d.calendars = body.calendars.map((cal) => ({ id: String(cal.id), name: String(cal.name || cal.id) }));
    renderSoon();
    return true;
  });
}

/**
 * The shown week's events, from the chosen calendars: each minute, when the page shows again, and when the
 * week or the choice changes. Only the backend asks the calendar's server, at most every 4 minutes (calendar.js).
 */
function loadWeek() {
  if (!liveState.on) {
    d.week = demoWeek(weekStart(new Date(), s.calWeek || 0));
    return;
  }
  if (!liveState.ready || privateWaits()) return; // a tablet without its household window would only get 403 (step 10)
  const week = ymd(weekStart(new Date(), s.calWeek || 0));
  const ids = ((cfg.calendar && cfg.calendar.ids) || []).map((id) => `&id=${encodeURIComponent(id)}`).join('');
  ask(`/api/ha/calendar?week=${week}${ids}`, (body) => {
    if (!body || body.week !== week || !Array.isArray(body.events)) return false;
    d.week = { week, events: body.events, unavailable: Array.isArray(body.unavailable) ? body.unavailable : [] };
    renderSoon();
    return true;
  }, 'week');
}

/** What is collected this week, for the evening card: every device may see it. */
function loadWaste() {
  if (!liveState.on) return;
  const own = cfg.calendar && 'waste' in cfg.calendar ? `?id=${encodeURIComponent(cfg.calendar.waste || '')}` : '';
  ask(`/api/ha/waste${own}`, (body) => {
    if (!body || !Array.isArray(body.days)) return false;
    d.waste = body.days.filter((day) => day && typeof day.date === 'string' && typeof day.title === 'string');
    renderSoon();
    return true;
  }, 'waste');
}

/** The hours and days ahead; the backend follows Home Assistant's forecast (forecast.js). */
function loadForecast() {
  ask('/api/ha/forecast', (body) => {
    if (!body) return false;
    d.forecast = readForecast(body);
    renderSoon();
    return true;
  });
}

/** What a person can choose from for the machines, the helpers and the doorbell, when the settings open: the backend knows those. */
function loadMachineChoices() {
  if (!liveState.on) {
    d.machineChoices = machineChoices(d.demoStates);
    d.helperChoices = helperChoices(d.demoHelpers);
    return;
  }
  if (!s.me || s.me.kind !== 'person') return;
  ask('/api/ha/helpers', (body) => {
    if (!body || !Array.isArray(body.helpers)) return false;
    d.machineChoices = machineChoices(liveState.states, body.helpers);
    d.helperChoices = helperChoices(body.helpers);
    d.bellChoices = bellChoices(liveState.states, body.helpers);
    renderSoon();
    return true;
  });
}

/** The first appointment for the night screen, only where the calendar may be seen. Asked when it comes on, and now and then. */
function loadNight() {
  const ids = (cfg.calendar && cfg.calendar.ids) || [];
  const week = ymd(weekStart(dayAhead(Date.now())));
  if (!liveState.on) {
    d.nightEvents = demoWeek(weekStart(dayAhead(Date.now()))).events.map((ev) => ({ ...ev, title: ev.title && i18n.tx(ev.title) }));
    return;
  }
  if (privateWaits() || !ids.length) {
    d.nightEvents = null;
    return;
  }
  ask(`/api/ha/calendar?week=${week}${ids.map((id) => `&id=${encodeURIComponent(id)}`).join('')}`, (body) => {
    if (!body || body.week !== week || !Array.isArray(body.events)) return false;
    d.nightEvents = body.events;
    return true;
  }, 'night');
}
window.setInterval(() => { if (resting) loadNight(); }, 15 * 60_000);

/** A day of the air in the room that is open (backend: history.js), again every five minutes while it is. */
function loadAir() {
  airOf = s.room;
  const air = (s.room && d.rooms[s.room] && d.rooms[s.room].air) || [];
  if (!air.length) return;
  if (!liveState.on) {
    d.airLines = demoAir(air);
    return;
  }
  ask(`/api/ha/history?${air.map(({ id }) => `id=${encodeURIComponent(id)}`).join('&')}`, (body) => {
    const lines = readAir(body);
    if (!lines) return false;
    d.airLines = { ...d.airLines, ...lines };
    renderSoon();
    return true;
  }, 'air');
}

/** The network map (network-live.js), every minute: devices come and go slowly. */
function loadNetwork() {
  if (privateWaits()) return; // a tablet without its household window would only get 403 (step 10)
  ask('/api/ha/network', (net) => {
    if (!net) return false;
    liveState.network = net;
    if (liveState.ready) liveSchedule();
    return true;
  });
}

function liveRefresh() {
  const wait = quiet();
  if (wait) {
    liveState.timer = window.setTimeout(liveRefresh, wait);
    return;
  }
  liveState.timer = 0;
  workOut();
  route({ background: true });
  render({ patch: true });
  timing.drawn();
}

function liveSchedule() {
  if (!liveState.timer) liveState.timer = window.setTimeout(liveRefresh, 300);
}

/**
 * The house from Home Assistant's registry and states, with the configuration read against it. All of it or
 * nothing: a configuration read against half a house would lose rooms, and the next edit would save that.
 */
function takeHouse(states) {
  return attempt('data/house', () => {
    const house = { ...d };
    buildLive(house, liveState.registry, states);
    const read = normalizeConfig(sync.config() || loadJson(CONFIG_KEY), house);
    Object.assign(d, house);
    cfg = read;
    return true;
  }, () => false);
}

function liveRegistry() {
  return window.fetch('/api/ha/registry', { credentials: 'same-origin', cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
}

/**
 * The stream: "states" (all of them, also after Home Assistant reconnects) and
 * "change". Until the registry is there, states and changes are collected.
 */
function liveConnect(start) {
  const source = new window.EventSource('/api/ha/stream', { withCredentials: true });
  let latest = null; // every state, kept current until the registry arrives
  liveState.source = source;

  const settle = () => {
    if (!latest) return;
    liveRegistry().then((registry) => {
      if (registry) liveState.registry = registry;
      if (!latest) return; // an earlier settle that was still waiting took these states already
      if (!liveState.registry) {
        window.clearTimeout(liveState.retry);
        liveState.retry = window.setTimeout(settle, 3000);
        return;
      }
      const states = latest;
      latest = null;
      const known = liveState.states;
      liveState.states = { ...states };
      const taken = takeHouse(states);
      if (liveState.ready) {
        checkBell(known, states); // somebody may have rung while the stream was gone for a moment
        liveSchedule(); // without a new house, the one it had
        return;
      }
      if (!taken) {
        // Never the demo's house, and never for ever "connecting": say it, and ask everything again.
        liveMessage('live.unreadable');
        liveState.retry = window.setTimeout(() => { latest = latest || { ...liveState.states }; settle(); }, 30_000);
        return;
      }
      workOut(); // the energy and the network can be here before the first states are
      liveState.ready = true;
      start();
    });
  };

  source.addEventListener('open', () => setDown('stream', false));
  // A message that arrives damaged is left out; the next one is whole.
  const read = (event) => attempt('data/stream', () => Object(JSON.parse(event.data)), () => null);
  const takeAll = (all) => {
    if (!all) return;
    latest = all;
    // Every state again: a tablet's household window may have opened or closed (step 10).
    if (paired()) loadTablet();
    setSun(latest['sun.sun']);
    settle();
  };
  source.addEventListener('states', (event) => {
    timing.back();
    if (liveState.ready) loadHa(); // also sent when Home Assistant is back: ask, rather than wait for the next minute
    takeAll(read(event));
  });
  // Home Assistant is away: how the house was when it went, which the title says too.
  source.addEventListener('last', (event) => {
    const last = read(event);
    if (!last || !Number.isFinite(last.at)) return;
    setDown('ha', true, last.at);
    takeAll(last.states);
  });
  source.addEventListener('change', (event) => {
    const change = read(event);
    if (!change) return;
    if (change.set && change.set['sun.sun']) setSun(change.set['sun.sun']);
    if ((change.remove || []).includes('sun.sun')) setSun(null);
    if (latest) {
      Object.assign(latest, change.set || {});
      (change.remove || []).forEach((id) => { delete latest[id]; });
      return;
    }
    if (!liveState.ready) return;
    checkBell(liveState.states, change.set || {});
    Object.assign(liveState.states, change.set || {});
    (change.remove || []).forEach((id) => { delete liveState.states[id]; });
    timing.changed(Object.keys(change.set || {}));
    applyStates(d, change.set || {});
    removeStates(d, change.remove || []);
    liveSchedule();
  });
  // The browser retries by itself; a closed stream (refused, or the server gone) checks the session now, then opens again.
  guardStream(source, window.EventSource.CLOSED, {
    gone: checkMe,
    retry: () => window.setTimeout(() => liveConnect(start), 10_000),
    always: () => {
      setDown('stream', true);
      if (liveState.ready) timing.lost();
      if (!liveState.ready) liveMessage('live.waiting');
    },
  });
}

/** A screen that nobody uses follows a new release by itself (update.js). The note of it outlives the reload, not the tab. */
const followRelease = createUpdate({
  fetch: (...args) => window.fetch(...args),
  build: BUILD,
  free: () => unused({
    now: Date.now(),
    usedAt: Math.max(usedAt, scrolledAt, releasedAt),
    editing: Boolean(s.settings || s.roomCfg || s.edit || s.planEdit || s.houseEdit || s.onboard),
    unlocked: s.lock.enabled && !s.locked,
    unsaved: sync.unsaved(),
    busy: quiet() > 0 || s.timers.length > 0, // a page that loads again has no sound until somebody taps
  }),
  store: {
    read() {
      try { return JSON.parse(window.sessionStorage.getItem(UPDATE_KEY)); } catch (err) { return null; }
    },
    write(note) {
      try {
        window.sessionStorage.setItem(UPDATE_KEY, JSON.stringify(note));
        return true;
      } catch (err) {
        return false; // storage blocked: without the note it could reload for ever
      }
    },
  },
  reload: () => window.location.reload(),
});

function boot() {
  booted = true;
  try { window.sessionStorage.removeItem('hhd.away'); } catch (err) { /* nothing kept either */ }
  if (s.timers.length) setTimers(s.timers); // one that ran before this page was loaded again
  s.layout = currentLayout();
  s.roomy = roomyNow();
  loadWeek(); // from here on the calendars are the household's own
  workOutHome();
  route();
  render();
  nightCheck();
  if (!wasHidden) afterPaint((at) => timing.opened(at));
  resetIdle();
  loadHa();
  setInterval(loadHa, 60_000);
  loadMe();
  // Every 15 minutes: keeps the contact time current, and a removed device wipes itself while open.
  setInterval(checkMe, 15 * 60 * 1000);
}

const askInfo = () => window.fetch('/api/info', { credentials: 'same-origin', cache: 'no-store' })
  .then(async (res) => startWith(res.status, await res.json().catch(() => null), res.status === 404 && (await window.fetch('/js/build-info.js', { cache: 'no-store' })).ok))
  .catch(() => 'again')
  .then((how) => {
    if (how === 'demo') return boot();
    if (how !== 'live') {
      if (how === 'signin') {
        // Safari's back button and a tab it reopens show this page from its cache, also without a session.
        return checkMe().then((me) => {
          const to = signInPage(me);
          return to ? window.location.replace(to) : window.setTimeout(askInfo, 3000);
        });
      }
      liveMessage('live.server');
      return window.setTimeout(askInfo, 3000);
    }
    liveState.on = true;
    setInterval(followRelease, CHECK_MS);
    loadEnergy();
    setInterval(loadEnergy, 5 * 60_000);
    loadNetwork();
    setInterval(loadNetwork, 60_000);
    d.calendars = []; // the demo's calendars never show in a live house
    d.waste = []; // nor what it says is collected; before the first answer, which may come before the house itself
    Object.assign(d, { costHistory: null, forecast: null, airLines: {}, sunLeft: null, machines: [], parcels: null, demoFavs: [], demoHelpers: [], helpers: [] });
    loadCalendars();
    setInterval(loadWeek, 60_000);
    loadWaste();
    setInterval(loadWaste, 15 * 60_000);
    loadForecast();
    setInterval(loadForecast, 15 * 60_000);
    loadAir();
    setInterval(loadAir, 5 * 60_000);
    loadCosts();
    setInterval(loadCosts, 10 * 60_000);
    // The clock and "motion recently" move on in a quiet house too.
    setInterval(() => { if (liveState.ready) liveSchedule(); }, 60_000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadWeek(); });
    s.sunLive = true;
    s.sun = 'unavailable'; // light until Home Assistant says the sun is down
    liveMessage('live.loading');
    return liveConnect(boot);
  });
askInfo();

/** The paired devices, for the settings. Only a signed-in person may list them. */
function loadDevices() {
  ask('/api/devices', (body) => {
    if (!body || !Array.isArray(body.devices)) return false;
    s.devices = body.devices;
    renderSoon();
    // Each tablet's lock, rights and PINs: without them a device row has no Tablet settings button.
    loadTablet();
    return true;
  });
}

/** What the household's settings were before, while the Maintenance tab is open. Only a signed-in person gets them. */
function loadEarlier() {
  if (s.settingsTab !== 'care' || !sync.on() || !s.me || s.me.kind !== 'person') return;
  ask('/api/config/history', (body) => {
    if (!body || !Array.isArray(body.versions)) return false;
    s.earlier = body.versions;
    renderSoon();
    return true;
  }, 'earlier');
}

const HA_STATES = ['connecting', 'connected', 'auth_failed', 'unreachable', 'stopped'];

/** The live connection's state, for the settings. A demo backend answers 404. */
function loadHa() {
  ask('/api/ha', (body) => {
    if (!body || !HA_STATES.includes(body.state)) return false;
    const n = (v) => (Number.isFinite(v) ? v : 0);
    const c = body.counts || {};
    if (liveState.on) setDown('ha', body.state !== 'connected');
    s.ha = { state: body.state, areas: n(c.areas), entities: n(c.entities), loaded: Boolean(body.counts) };
    renderSoon();
    return true;
  });
}
/**
 * Who is signed in. A paired device notes each answer, keeps no household
 * data, and wipes itself once its session was removed or has expired: every
 * 15 minutes, and at once when the live stream is refused (guardStream).
 * Null when nobody is; undefined without an answer (no network, or the server is restarting).
 */
function checkMe() {
  return window.fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
    .then((res) => {
      if (res.status === 401) {
        const next = afterUnauthorized({ paired: loadJson(PAIRED_KEY), signedIn: Boolean(s.me && s.me.signedIn) });
        if (next === 'wipe') wipeLocal();
        if (next !== 'stay') {
          window.location.reload();
          return null;
        }
      }
      if (res.status >= 500) throw new Error('no answer');
      return res.ok ? res.json() : null;
    })
    .then((me) => {
      if (!me || !me.signedIn) return null;
      if (me.kind === 'device') {
        saveJson(PAIRED_KEY, 'true');
        saveJson(CONTACT_KEY, String(Date.now()));
        try { window.localStorage.removeItem(CONFIG_KEY); } catch (err) { /* nothing stored */ }
      }
      return me;
    })
    .catch(() => undefined);
}

/** Signed out: the page is emptied first, so the browser's back button has nothing to bring back. */
function leave() {
  root.textContent = '';
  window.location.replace('/auth/signed-out');
}
// A page the back button brings back as it was: ask again who is signed in, and reload when nobody is.
window.addEventListener('pageshow', (event) => { if (event.persisted) checkMe(); });

/** The household's configuration, asked again soon as long as the first answer is not in. */
function firstSync(wait = 5_000) {
  syncConfig().then(() => { if (!sync.on()) window.setTimeout(() => firstSync(longer(wait)), wait); });
}

/** Has the browser keep the page that shows when the server is away while this one is opened or loaded again (sw.js). */
function keepAwayPage() {
  if (!navigator.serviceWorker) return; // private browsing, or no https
  navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(buildId(BUILD))}`).catch(() => {});
}

function loadMe(wait = 5_000) {
  checkMe()
    .then((me) => {
      if (me === undefined) window.setTimeout(() => loadMe(longer(wait)), wait);
      if (!me) return;
      s.me = { signedIn: true, kind: me.kind === 'device' ? 'device' : 'person', name: String(me.name || '') };
      renderSoon();
      loadTablet();
      keepAwayPage();
      if (s.me.kind === 'person') loadDevices();
      if (s.settings) loadMachineChoices(); // opened before it was known who this is
      firstSync();
      setInterval(syncConfig, 60_000);
    });
}
