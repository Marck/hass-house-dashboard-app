// The weather, the appliances, the parcels and the spare solar power on the home screen, and the night screen: what they
// say, that they stay away without data, and that names from Home Assistant are shown as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { edit, normalizeConfig } from '../../app/frontend/js/config.js';
import { machineChoices, machinesNow, MACHINES_MAX } from '../../app/frontend/js/machines.js';
import { context } from '../../app/frontend/js/views/app.js';
import { nightScreen } from '../../app/frontend/js/views/night.js';
import { LAYOUTS, render, setup } from './helpers.js';

const main = readFileSync(new URL('../../app/frontend/js/main.js', import.meta.url), 'utf8');
const H = 3_600_000;
const HOSTILE = '<img src=x onerror=1>';
const hour = () => new Date().setMinutes(0, 0, 0);
const part = (html, id) => (new RegExp(`<section[^>]*id="${id}">.*?</section>`, 's').exec(html) || [''])[0];

test('weather: the rain in one line, twelve hours and the days, in every layout and both languages', () => {
  LAYOUTS.forEach((layout) => ['en', 'nl'].forEach((lang) => {
    const card = part(render({ lang, state: { layout } }), 'card-weather');
    assert.equal((card.match(/<li>/g) || []).length, 12 + 6, `${layout} ${lang}`);
    assert.match(card, lang === 'en' ? /Dry until \d\d:00, then rain\./ : /Droog tot \d\d:00, daarna regen\./);
    const today = createI18n(lang);
    assert.ok(card.includes(`<small>${today.weekday(new Date().getDay())}</small>`) && !/undefined|NaN|null/.test(card));
  }));
});

test('weather: no card without a forecast, except while the layout is edited; an odd one shows dashes', () => {
  const none = (state) => render({ state, tweak: (cfg, d) => { d.forecast = null; } });
  assert.ok(!none({}).includes('slot-weather'));
  assert.match(none({ edit: true }), /slot-weather.*No forecast from Home Assistant/s);
  const card = part(render({ tweak: (cfg, d) => { d.forecast = { hours: [{ at: hour(), condition: null, rain: null, chance: 80, temp: null }], days: [{ at: hour(), condition: 'fog', rain: null, chance: 5, high: null, low: null }], unit: '°C', rainUnit: 'mm', by: HOSTILE }; } }), 'card-weather');
  assert.match(card, /<b>-<\/b><small class="wx-wet">80%/);
  assert.ok(!card.includes(HOSTILE) && card.includes('&lt;img'));
});

test('appliances: what runs and what is done; one line when nothing does; no card in a house without', () => {
  const now = Date.now() / 1000;
  const card = (machines, more = {}) => part(render({ tweak: (cfg, d) => Object.assign(d, { machines, sunLeft: null, ...more }) }), 'card-machines');
  const one = (state, more = {}) => ({ id: 'sensor.a', kind: 'washer', name: 'x', state, since: now - 60, ...more });
  assert.match(card([one('running')]), /Washing machine<\/b><small>Running since \d\d:\d\d/);
  assert.match(card([one('done')]), /is-done.*Done since/s);
  assert.match(card([one('running', { watts: 1830, since: null })]), /Running, uses 1,830.W/);
  assert.match(card([one('other', { text: HOSTILE })]), /&lt;img/);
  assert.match(card([one('unknown')]), /Does not answer/);
  assert.match(card([one('idle')]), /Nothing is running\./);
  assert.ok(!card([one('idle')]).includes('<ul'));
  assert.match(card([one('idle', { kind: null, icon: null, name: HOSTILE }), one('running', { kind: null, icon: null, name: HOSTILE })]), /&lt;img/);
  assert.equal(card([]), '');
});

test('spare solar power: a chip on the home screen, and a hint only when there is something to start', () => {
  const html = (on, state) => render({ tweak: (cfg, d) => Object.assign(d, { sunLeft: { on, watts: 1240, from: 1 }, machines: [{ id: 'sensor.a', kind: 'washer', name: 'x', state, since: null }] }) });
  assert.match(html(true, 'idle'), /href="#\/energy"[^>]*>.*Solar to spare <b>1\.2.kW/s);
  assert.match(part(html(true, 'idle'), 'card-machines'), /a good moment to start an appliance/);
  assert.ok(!part(html(true, 'running'), 'card-machines').includes('good moment'));
  assert.ok(!html(false, 'idle').includes('Solar to spare'));
});

test('parcels: on the evening card, switched off with one switch, and never the ones that are sent', () => {
  const card = (parcels, tweak = () => {}) => render({ tweak: (cfg, d) => { d.parcels = parcels; tweak(cfg); } });
  const at = new Date().setHours(14, 5, 0, 0);
  assert.match(card({ coming: 1, collect: 0, next: at, known: true }), /1 parcel on its way, the next one today around 14:05/);
  assert.match(card({ coming: 2, collect: 1, next: at + 24 * H, known: true }), /2 parcels on their way, the next one tomorrow around 1\d:05\. 1 parcel ready to collect/);
  assert.ok(!/parcel/.test(card({ coming: 0, collect: 0, next: null, known: true })));
  assert.ok(!/parcels? on/.test(card({ coming: 2, collect: 0, next: null, known: true }, (cfg) => edit.toggleParcels(cfg))));
  const settings = (known) => render({ state: { settings: true }, tweak: (cfg, d) => { d.parcels = { coming: 0, collect: 0, next: null, known }; } });
  assert.ok(settings(true).includes('data-action="parcels-toggle"') && !settings(false).includes('parcels-toggle'), 'no switch for what a house does not have');
});

test('the settings: machines found by themselves, chosen, removed and back to found', () => {
  const { d, cfg } = setup();
  const list = () => machinesNow(d.demoStates, cfg.machines).map((m) => m.id);
  assert.equal(list().length, 3);
  assert.ok(edit.removeMachine(cfg, list(), 'input_select.dryer_status'));
  assert.equal(list().length, 2);
  assert.ok(edit.addMachine(cfg, list(), 'sensor.oven_power') && !edit.addMachine(cfg, list(), 'sensor.oven_power') && !edit.addMachine(cfg, list(), '../x'));
  assert.deepEqual(normalizeConfig(JSON.parse(JSON.stringify(cfg)), d).machines, cfg.machines, 'kept');
  assert.deepEqual(normalizeConfig({ ...cfg, machines: [] }, d).machines, [], 'none is a choice too');
  cfg.machines = Array.from({ length: MACHINES_MAX }, (_, i) => `sensor.m${i}`);
  assert.ok(!edit.addMachine(cfg, cfg.machines, 'sensor.more'));
  assert.ok(edit.autoMachines(cfg) && !edit.autoMachines(cfg) && !('machines' in cfg));
  assert.ok(!('parcels' in normalizeConfig(cfg, d)));

  const states = { 'sensor.plug_w': { s: '3', a: { unit_of_measurement: 'W', friendly_name: 'Plug' } }, 'sensor.temp': { s: '3', a: { unit_of_measurement: '°C' } }, 'light.wash_status': { s: 'on', a: {} }, 'sensor.dryer_state': { s: 'off', a: {} } };
  assert.deepEqual(machineChoices(states, [{ id: 'input_select.a', name: 'A' }, null, { id: 7 }]).map((x) => x.id), ['input_select.a', 'sensor.plug_w', 'sensor.dryer_state']);
  const html = render({ state: { settings: true }, tweak: (c, x) => { x.machineChoices = [{ id: 'sensor.plug_w', name: HOSTILE }]; } });
  assert.match(part(html, 'set-machines'), /&lt;img src=x onerror=1&gt; \(sensor\.plug_w\)/);
});

test('the night screen: the time, the temperatures and what matters tomorrow; nothing that is private', () => {
  const at = new Date(2026, 5, 1, 23, 14).getTime();
  const show = (lang, more = {}, tweak = () => {}) => {
    const { d, cfg, s } = setup({ lang });
    Object.assign(d, { weather: { temp: 7, conditionKey: 'weather.cloudy' }, waste: [{ date: '2026-06-02', title: `Paper ${HOSTILE}` }], nightEvents: null, forecast: null, ...more });
    cfg.calendar = { ids: ['calendar.a'], colors: {} };
    tweak(cfg);
    return nightScreen(context(s, d, createI18n(lang), cfg), at);
  };
  const html = show('nl');
  assert.match(html, /23:14/);
  assert.match(html, /maandag 1 juni/);
  assert.match(html, /Binnen 20° · Buiten 7.°C, bewolkt/);
  assert.match(html, /Morgen opgehaald: Paper &lt;img/);
  assert.ok(!html.includes(HOSTILE));
  const event = { cal: 'calendar.a', start: new Date(2026, 5, 2, 9).toISOString(), allDay: false, private: false, title: `Dentist ${HOSTILE}` };
  assert.match(show('en', { nightEvents: [event] }), /Tomorrow <b>09:00<\/b> Dentist &lt;img/);
  assert.match(show('en', { nightEvents: [{ ...event, private: true, title: null }] }), /<b>09:00<\/b> Private/);
  assert.ok(!show('en', {}, (cfg) => { cfg.calendar.waste = null; }).includes('Paper'));
  const bare = show('en', { weather: null, waste: [], rooms: {} });
  assert.ok(bare.includes('23:14') && !/undefined|NaN|null|night-facts/.test(bare));
});

test('the night screen covers the dashboard: a tap only wakes it, and nothing is drawn behind it', () => {
  assert.match(main, /if \(resting\) return; \/\/ nobody sees it/);
  assert.match(main, /nightEl\.addEventListener\('click', \(\) => \{ resetIdle\(\); wake\(\); \}\)/);
  assert.match(main, /if \(resting\) \{\s+event\.preventDefault\(\);\s+wake\(\);\s+return;/, 'a key is used up too');
  const page = readFileSync(new URL('../../app/frontend/index.html', import.meta.url), 'utf8');
  assert.ok(page.indexOf('id="night"') > page.indexOf('id="app"') && /id="night" class="night" hidden/.test(page), 'beside the app, not in it');
  assert.match(readFileSync(new URL('../../app/frontend/js/boot.js', import.meta.url), 'utf8'), /sessionStorage\.getItem\('hhd\.rest'\)/);
});
