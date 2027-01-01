// Step 10 in the interface: what a paired tablet shows before and after its
// household PIN, and what a person sees for each tablet. The backend decides
// (tests/backend); these check that the screens follow its answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, viewAll } from './helpers.js';
import { kindOf, isBlocked, defaultLock } from '../../app/frontend/js/lock.js';
import { TABLET_RIGHTS, newPin, withTabletChange } from '../../app/frontend/js/views/tablet.js';

const PAIRED = { signedIn: true, kind: 'device', name: 'Hall' };
const PERSON = { signedIn: true, kind: 'person', name: 'A' };
const pins = (unlock, household) => ({ unlock, household });
const self = (level, household = true) => ({ commands: 'off', level, method: 'hold', idle: 2, rights: { lights: true, music: true }, pins: pins(false, household), pinsOff: false, wait: 0 });

/** A live home screen with people and a chosen calendar, as a paired tablet or a person sees it. */
function live(me, tablet, state = {}) {
  const ctx = setup({ state: { me, tablet, calWeek: 0, ...state }, tweak: (cfg, d) => { cfg.calendar = { ...(cfg.calendar || {}), ids: ['calendar.family'] }; d.live = true; } });
  ctx.d.live = true;
  ctx.d.week = { week: 'x', events: [], unavailable: [] };
  return ctx;
}

test('a paired tablet without its household window shows no people, calendar or network', () => {
  for (const tablet of [null, self('locked'), self('unlocked')]) {
    const { c, d } = live(PAIRED, tablet);
    const html = viewAll(c);
    assert.ok(!html.includes('class="people"'), 'no people list');
    assert.ok(html.includes('household-gate') && html.includes('id="card-week"'), 'the calendar card waits for the PIN');
    assert.ok(!html.includes('class="cal-week'), 'no week');
    d.people.forEach((p) => assert.ok(!html.includes(c.t(p.nameKey)), 'no person name'));
    c.s.view = 'network';
    const net = viewAll(c);
    assert.ok(net.includes('household-gate'), 'the network waits for the PIN');
    assert.ok(!net.includes('net-rows'), 'no network devices');
  }
});

test('with nobody to show there is no empty list', () => {
  const { c, d } = live(PAIRED, self('household'));
  d.people = [];
  assert.ok(!viewAll(c).includes('class="people"'));
});

test('with its household window open, a tablet shows them, and a way to close it', () => {
  const { c } = live(PAIRED, self('household'));
  const html = viewAll(c);
  assert.ok(html.includes('class="people"'));
  assert.ok(!html.includes('household-gate'));
  assert.ok(html.includes('data-action="household-close"'));
});

test('a person and the demo never see the household gate', () => {
  const person = live(PERSON, { commands: 'off', recent: false, tablets: {} });
  assert.ok(!viewAll(person.c).includes('household-gate'));
  const demo = setup({ state: { me: PAIRED, tablet: self('locked') } });
  assert.ok(!viewAll(demo.c).includes('household-gate'), 'demo data is not private');
});

test('the gate offers the PIN only when the tablet has one', () => {
  const withPin = viewAll(live(PAIRED, self('locked', true)).c);
  assert.ok(withPin.includes('data-action="household-pin"'));
  const without = viewAll(live(PAIRED, self('locked', false)).c);
  assert.ok(!without.includes('data-action="household-pin"'));
  assert.ok(without.includes(live(PAIRED, null).c.t('household.noPin')));
});

test('the household PIN is a way in, so a locked tablet allows it; closing only gives less', () => {
  const lock = { ...defaultLock(), enabled: true, scope: 'all' };
  ['household-pin', 'household-close', 'pin6-digit', 'pin6-back', 'pin6-cancel'].forEach((name) => {
    assert.equal(kindOf(name), 'unlock', name);
    assert.equal(isBlocked(lock, true, name), false, name);
  });
  // Every tablet setting stays a setting: locked away on a locked device.
  ['tablet-right', 'tablet-pin', 'tablet-pin-remove', 'tablet-method', 'tablet-idle', 'tablet-lock', 'tablet-open', 'commands-stop', 'commands-resume', 'sign-out-everywhere'].forEach((name) => {
    assert.equal(kindOf(name), 'settings', name);
    assert.equal(isBlocked(lock, true, name), true, name);
  });
});

test('the 6-digit pad shows six dots and no digits typed', () => {
  const { c } = live(PAIRED, self('locked'), { pin6: { mode: 'household', entry: '123' } });
  const html = viewAll(c);
  assert.equal((html.match(/<i class="is-on"><\/i>/g) || []).length, 3);
  assert.equal((html.match(/<p class="pin-dots"[^>]*>(<i[^>]*><\/i>){6}<\/p>/g) || []).length, 1, 'six dots');
  const words = html.replace(/<svg[^]*?<\/svg>| data-style="[^"]*"/g, ''); // a drawing is full of numbers
  assert.ok(!words.includes('123'), 'what was typed never shows');
});

test('a new PIN is typed twice; two different ones save nothing and it starts again', () => {
  const p = { mode: 'set', device: 'd1', which: 'household', entry: '' };
  const type = (digits) => { p.entry = digits; return newPin(p); };
  assert.equal(type('135790'), null, 'once is not enough');
  assert.equal(p.entry, '');
  assert.equal(type('135791'), null, 'not the same');
  assert.equal(p.wrong, true);
  assert.equal(type('135791'), null, 'the second try of before does not count as a first one');
  assert.equal(p.wrong, false);
  assert.equal(type('135791'), '135791');
  assert.ok(!p.first && !p.entry, 'nothing is kept');
});

test('the pad says whether it is the first or the second time, and never what was typed', () => {
  const pad = (which, first, lang) => viewAll(setup({ lang, state: { settings: true, me: PERSON, pin6: { mode: 'set', device: 'd1', which, entry: '', first } } }).c);
  assert.ok(pad('household', '').includes('New household PIN') && pad('unlock', '').includes('New unlock PIN'));
  const again = pad('household', '135790');
  assert.ok(again.includes('Repeat the household PIN') && again.includes('The same 6 digits once more.'));
  assert.ok(!again.includes('135790'));
  assert.ok(pad('unlock', '135790', 'nl').includes('Herhaal de ontgrendel-PIN'));
});

/** A person in the settings with one paired tablet, its panel open. */
function personSettings(tab, recent = true, commands = 'off') {
  const devices = [{ id: 'd1', name: 'Hall', created: 0, lastSeen: 0 }];
  const tablet = { commands, recent, tablets: { d1: tab } };
  return setup({ state: { settings: true, me: PERSON, devices, tablet, tabletOpen: 'd1', pairForm: { code: '', name: '' } } });
}
const TAB = { level: 'locked', method: 'hold', idle: 2, rights: { lights: true, music: true, climate: false, switches: false, scenes: false, watering: false }, pins: pins(false, false), pinsOff: false };

test('a person sees a tablet\'s rights, unlock method and both PINs, but never a PIN', () => {
  const { c } = personSettings({ ...TAB, pins: pins(true, true) });
  const html = viewAll(c);
  TABLET_RIGHTS.forEach((key) => assert.ok(html.includes(`data-action="tablet-right" data-arg="d1" data-val="${key}"`), key));
  assert.ok(html.includes('data-action="tablet-pin" data-arg="d1" data-val="unlock"'));
  assert.ok(html.includes('data-action="tablet-pin" data-arg="d1" data-val="household"'));
  assert.ok(html.includes('data-action="tablet-pin-remove"'));
  assert.ok(!/salt|hash|scrypt/i.test(html), 'no PIN material');
});

test('without a recent sign-in every tablet control is disabled and a sign-in is offered', () => {
  const { c } = personSettings(TAB, false);
  const html = viewAll(c);
  const controls = html.match(/<button[^>]*data-action="tablet-(right|pin|method|idle)"[^>]*>/g) || [];
  assert.ok(controls.length >= TABLET_RIGHTS.length + 2);
  controls.forEach((b) => assert.ok(b.includes(' disabled'), b));
  assert.ok(html.includes('data-action="sign-in-again"'));
  // Pairing one more device asks for the same.
  assert.ok(html.includes('Pairing a device needs a sign-in in the last 10 minutes.'));
  assert.match(html, /<button[^>]* disabled data-action="device-approve"/);
  const now = viewAll(personSettings(TAB).c);
  assert.ok(!now.includes('Pairing a device needs') && !/<button[^>]* disabled data-action="device-approve"/.test(now));
});

test('a tablet that went shut after too many PIN tries says how to open it again', () => {
  const STAYS = 'It stays locked until you set a new unlock PIN, or let it unlock with a hold.';
  const text = (tab) => viewAll(personSettings({ ...TAB, pinsOff: true, ...tab }).c);
  assert.ok(text({ method: 'pin' }).includes(`PINs are off after too many tries. ${STAYS}`));
  assert.ok(!text({ method: 'hold' }).includes(STAYS), 'one that unlocks with a hold still does');
  assert.ok(!text({ method: 'pin', pinsOff: false, pins: pins(true, false) }).includes(STAYS));
});

test('the unlock PIN method needs an unlock PIN first', () => {
  const pick = (tab) => (viewAll(personSettings(tab).c).match(/<button[^>]*data-action="tablet-method"[^>]*data-val="pin"[^>]*>/) || [''])[0];
  assert.ok(pick(TAB).includes(' disabled'));
  assert.ok(!pick({ ...TAB, pins: pins(true, false) }).includes(' disabled'));
});

test('commands: off shows no switch, on offers stop, stopped offers resume only after a recent sign-in', () => {
  const html = (commands, recent = true) => viewAll(personSettings(TAB, recent, commands).c);
  assert.ok(!html('off').includes('commands-stop') && !html('off').includes('commands-resume'));
  assert.ok(html('on').includes('data-action="commands-stop"'));
  assert.match(html('stopped'), /data-action="commands-resume"(?![^>]*disabled)/);
  assert.match(html('stopped', false), /data-action="commands-resume"[^>]*disabled/);
  assert.ok(html('off').includes('data-action="sign-out-everywhere"'));
});

test('a paired tablet sees no tablet settings or commands switch, only its own household line', () => {
  const { c } = setup({ state: { settings: true, me: PAIRED, tablet: self('locked'), devices: null, pairForm: { code: '', name: '' } } });
  const html = viewAll(c);
  assert.ok(!html.includes('tablet-right') && !html.includes('commands-stop') && !html.includes('sign-out-everywhere'));
  assert.ok(html.includes('data-action="household-pin"'));
});

test('"enabled for commands" is offered for switches only, and enabling asks a second tap', () => {
  const { d } = setup();
  const room = Object.keys(d.rooms).find((id) => d.rooms[id].switches.length && d.rooms[id].lights.length) || Object.keys(d.rooms).find((id) => d.rooms[id].switches.length);
  const sw = d.rooms[room].switches[0];
  const html = viewAll(setup({ state: { room, roomCfg: true } }).c);
  assert.ok(html.includes(`data-action="entity-commands" data-arg="${sw}"`));
  d.rooms[room].lights.forEach((id) => assert.ok(!html.includes(`data-action="entity-commands" data-arg="${id}"`), 'not for a light'));
  const asking = viewAll(setup({ state: { room, roomCfg: true, confirm: `cmd:${sw}` } }).c);
  assert.ok(asking.includes('Tap again to allow switching it from the dashboard'));
  assert.equal(kindOf('entity-commands'), 'settings', 'a setting: locked away on a locked device');
});

test('a paired tablet without a household PIN says where a person sets it', () => {
  const { c } = setup({ state: { settings: true, me: PAIRED, tablet: self('locked', false), devices: null, pairForm: { code: '', name: '' } } });
  const html = viewAll(c);
  assert.ok(html.includes(c.t('household.noPin')), 'it points to Settings, Devices');
  assert.ok(!html.includes('data-action="household-pin"'), 'and offers no PIN pad without a PIN');
});

test('each paired device can be renamed and shows the time it was last used', () => {
  const { c } = personSettings(TAB);
  c.s.devices = [{ id: 'd1', name: 'Hall', created: 0, lastSeen: Date.UTC(2026, 11, 22, 9, 41) }];
  const html = viewAll(c);
  assert.ok(html.includes('data-action="device-rename" data-arg="d1"'));
  const used = html.match(/<small>[^<]*2026[^<]*<\/small>|<small>[^<]*26[^<]*<\/small>/);
  assert.ok(used && /\d{1,2}[:.]\d{2}/.test(used[0]), `a time, not only a date: ${used && used[0]}`);
});

test('a person\'s change shows at once: the switch moves on the tap, before the answer and its "Saved"', () => {
  const { c } = personSettings(TAB);
  const before = c.s.tablet;
  const switchOn = (html, key) => /aria-checked="true"/.test((html.match(new RegExp(`<button[^>]*data-action="tablet-right"[^>]*data-val="${key}"[^>]*>`)) || [''])[0]);
  assert.equal(switchOn(viewAll(c), 'climate'), false);
  c.s.tablet = withTabletChange(before, 'd1', { rights: { ...TAB.rights, climate: true } });
  assert.equal(switchOn(viewAll(c), 'climate'), true, 'on as soon as it is tapped');
  assert.equal(before.tablets.d1.rights.climate, false, 'the state it came from is not changed');
  assert.equal(c.s.tablet.tablets.d1.rights.lights, true, 'the other rights stay');
  assert.equal(withTabletChange(before, 'nope', { idle: 5 }), before, 'no such tablet, nothing changes');
  assert.equal(withTabletChange(before, 'd1', { idle: 5 }).tablets.d1.idle, 5);
});
