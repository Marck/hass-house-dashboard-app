// Shared setup for the unit tests. The views are plain string renderers, so
// the whole UI can be rendered and inspected without a browser.
import { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { failures } from '../../app/frontend/js/attempt.js';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { defaultConfig } from '../../app/frontend/js/config.js';
import { applyConfig } from '../../app/frontend/js/model.js';
import { defaultLock } from '../../app/frontend/js/lock.js';
import { defaultAccess } from '../../app/frontend/js/onboard.js';
import { appView, context } from '../../app/frontend/js/views/app.js';
import { canEditConfig } from '../../app/frontend/js/views/parts.js';
import { SETTINGS_TABS } from '../../app/frontend/js/views/editor.js';

// A piece that cannot be drawn no longer throws (attempt.js), so every test file that imports this checks that
// nothing did. A test that breaks something on purpose empties the list itself.
afterEach(() => {
  const seen = [...failures].map(([name, f]) => `${name}: ${f.message}`);
  failures.clear();
  assert.deepEqual(seen, [], 'every piece could be drawn');
});

export const LAYOUTS = ['desktop', 'landscape', 'tablet', 'phone'];

const STATE = {
  theme: { mode: 'auto', manual: 'light' }, sun: 'above', layout: 'desktop', netWidth: 1000, view: 'home', room: null, roomCfg: false,
  settings: false, floor: 'floor_01', netTab: 'network', netView: 'all', site: 'site_01', device: null, evPeriod: 'day', menu: null,
  edit: false, planEdit: false, planItem: null, houseEdit: false, roomy: true, confirm: null, locked: false, pinPad: false, pinEntry: '', diag: null,
  grouping: false, musicSel: null, musicPick: [], onboard: null, type: 'normal', timers: [], timerForm: { name: '' }, staysOn: false,
};

/** What main.js collects from the browser for the diagnostics section. */
export const DIAG = {
  agent: 'Test browser <1.0>', width: 1024, height: 768, touch: true,
  checks: ['storage', 'plural', 'currency', 'cssEscape', 'matchMedia', 'pointer', 'file', 'backdrop', 'clipPath', 'colorScheme'].map((id, i) => ({ id, ok: i !== 7 })),
};

/** What measure.js reports, with a value over its budget and one not measured. */
export const MEASURED = {
  live: true, goal: { open: 3000, first: 6000, tap: 200, shown: 2000, back: 15000 },
  since: { at: 1_800_000_000_000, ms: 90_000_000, renewed: true }, starts: { count: 3, renewed: 1 },
  open: { ms: 1800, ok: true }, taps: { count: 40, usual: 60, slow: 9, ok: false }, shown: { count: 0, usual: null, longest: null, ok: null }, back: { count: 2, longest: 4000, ok: true },
};

/** Build fixture, configuration and render context. tweak(cfg, d) runs before the config is applied. */
export function setup({ lang = 'en', state = {}, tweak } = {}) {
  const d = createFixture();
  const cfg = defaultConfig(d);
  if (tweak) tweak(cfg, d);
  applyConfig(d, cfg);
  const s = { ...STATE, lang, lock: defaultLock(), access: defaultAccess(), ...state };
  return { d, cfg, s, c: context(s, d, createI18n(lang), cfg) };
}

/** The settings are in parts, one shown at a time: without a settingsTab this gives every part, one after the other. */
export const viewAll = (c) => (c.s.settings && !c.s.settingsTab && !c.s.locked && canEditConfig(c.s) ? SETTINGS_TABS.map((settingsTab) => appView({ ...c, s: { ...c.s, settingsTab } })).join('') : appView(c));

export const render = (options) => viewAll(setup(options).c);

/** A configuration with every EV statistic mapped, one of them to an entity that does not exist. */
export function evConfigured(cfg) {
  cfg.cards.energy.push('ev');
  Object.assign(cfg.ev.map, { status: 'sensor_01', power: 'sensor_03', energy: 'sensor_05', soc: 'sensor_06', duration: 'sensor_07', cost: 'sensor_99' });
}
