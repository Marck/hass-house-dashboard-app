import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixture, demoWeek } from '../../app/frontend/js/fixtures/synthetic.js';
import { CALENDAR_COLORS, calendarColor, defaultConfig, edit, normalizeConfig } from '../../app/frontend/js/config.js';
import { weekStart, weekCard } from '../../app/frontend/js/views/calendar.js';
import { LAYOUTS, setup, render } from './helpers.js';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const thisWeek = (offset = 0) => demoWeek(weekStart(new Date(), offset));

test('weekStart: the Monday of the week, at midnight, offset by whole weeks', () => {
  const wed = new Date(2026, 11, 9, 15, 30);
  assert.equal(ymd(weekStart(wed)), '2026-12-07');
  assert.equal(ymd(weekStart(new Date(2026, 11, 13, 23))), '2026-12-07', 'Sunday belongs to the week before');
  assert.equal(ymd(weekStart(wed, 1)), '2026-12-14');
  assert.equal(ymd(weekStart(wed, -1)), '2026-11-30');
  assert.equal(weekStart(wed).getHours(), 0);
});

test('calendar config: the demo starts with its calendars, ids and colours are checked', () => {
  const d = createFixture();
  const cfg = defaultConfig(d);
  assert.deepEqual(cfg.calendar.ids, ['calendar.demo_family', 'calendar.demo_work']);
  assert.deepEqual(defaultConfig({ ...d, calendars: [{ id: 'calendar.real', name: 'Real' }] }).calendar.ids, [], 'a real house starts with none chosen');
  const raw = { ...cfg, calendar: { ids: ['calendar.a', 'calendar.a', '../x', 7, 'light.x', 'calendar.b'], colors: { 'calendar.a': 'purple', 'calendar.b': 'pink', bad: 'red' } } };
  const norm = normalizeConfig(raw, d).calendar;
  assert.deepEqual(norm.ids, ['calendar.a', 'calendar.b']);
  assert.deepEqual(norm.colors, { 'calendar.a': 'purple' });
  const many = { ...cfg, calendar: { ids: Array.from({ length: 20 }, (_, i) => `calendar.c${i}`) } };
  assert.equal(normalizeConfig(many, d).calendar.ids.length, 10);
});

test('choosing calendars gives each its own colour, and the colour can be changed', () => {
  const d = createFixture();
  const cfg = normalizeConfig({ ...defaultConfig(d), calendar: { ids: [] } }, d);
  assert.deepEqual(cfg.calendar.ids, []);
  assert.ok(edit.toggleCalendar(cfg, 'calendar.a'));
  assert.ok(edit.toggleCalendar(cfg, 'calendar.b'));
  assert.notEqual(calendarColor(cfg, 'calendar.a'), calendarColor(cfg, 'calendar.b'));
  assert.ok(edit.setCalendarColor(cfg, 'calendar.b', 'red'));
  assert.equal(calendarColor(cfg, 'calendar.b'), 'red');
  assert.ok(!edit.setCalendarColor(cfg, 'calendar.b', 'pink'));
  assert.ok(!edit.setCalendarColor(cfg, 'nope', 'red'));
  assert.ok(!edit.toggleCalendar(cfg, '../x'));
  assert.ok(edit.toggleCalendar(cfg, 'calendar.a'));
  assert.deepEqual(cfg.calendar.ids, ['calendar.b']);
  assert.ok(CALENDAR_COLORS.includes(calendarColor(cfg, 'calendar.unknown')));
});

test('the Week card shows the chosen calendars, each in its colour, in every layout and language', () => {
  for (const lang of ['en', 'nl']) {
    for (const layout of LAYOUTS) {
      const html = render({ lang, state: { layout }, tweak: (cfg, d) => { d.week = thisWeek(); edit.setCalendarColor(cfg, 'calendar.demo_work', 'orange'); } });
      assert.ok(html.includes('id="card-week"'), `${lang} ${layout}`);
      assert.equal((html.match(/class="cal-day/g) || []).length, 7, 'Monday to Sunday');
      assert.ok(html.includes('cal-ev cal-teal'), 'family in its colour');
      assert.ok(html.includes('cal-ev cal-orange'), 'work in the chosen colour');
      assert.ok(html.includes(lang === 'nl' ? 'Privé' : 'Private'));
      assert.ok(!html.includes('[cal.'), 'no missing translation');
      assert.equal(html.includes('cal-week is-list'), layout === 'phone');
    }
  }
});

test('a private item shows its times and "private", never a title', () => {
  const { c, d } = setup({ tweak: (cfg, dd) => { dd.week = thisWeek(); } });
  d.week.events.forEach((ev) => { if (ev.private) ev.title = 'SHOULD NOT SHOW'; });
  d.week.events.push({ ...d.week.events[0], title: '<b>x</b>', private: false });
  const html = weekCard(c);
  assert.ok(!html.includes('SHOULD NOT SHOW'));
  assert.ok(html.includes('is-private'));
});

test('a live title is escaped; a calendar that is not chosen does not show', () => {
  const { c, d, cfg } = setup({ tweak: (cfg2, dd) => { dd.week = thisWeek(); } });
  d.live = true;
  d.week = { week: d.week.week, events: [
    { cal: 'calendar.demo_family', start: `${d.week.week}T09:00:00`, end: `${d.week.week}T10:00:00`, allDay: false, private: false, title: '<img src=x onerror=alert(1)>' },
    { cal: 'calendar.other', start: `${d.week.week}T11:00:00`, end: `${d.week.week}T12:00:00`, allDay: false, private: false, title: 'Not chosen' },
  ], unavailable: ['calendar.demo_work'] };
  const html = weekCard(c);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('Not chosen'));
  assert.ok(html.includes('menu-note is-warn'), 'an unreadable calendar is mentioned');
  cfg.calendar.ids = [];
  d.calendars = [{ id: 'calendar.real', name: 'Real' }];
  const ask = weekCard(c);
  assert.ok(ask.includes('id="card-week"') && ask.includes(c.t('cal.choose')), 'live with calendars but none chosen: the card asks for one');
  assert.ok(!ask.includes('class="cal-week'), 'and shows no empty week');
  d.calendars = [];
  assert.equal(weekCard(c), '', 'live while Home Assistant has no calendar: no card');
  delete d.calendars;
  assert.equal(weekCard(c), '', 'nor before the list has loaded');
  c.s.edit = true;
  assert.ok(weekCard(c).includes('id="card-week"'), 'but it stays reachable while editing');
});

test('week navigation stops at one week back and four ahead', () => {
  const at = (calWeek) => weekCard(setup({ state: { calWeek }, tweak: (cfg, d) => { d.week = thisWeek(calWeek); } }).c);
  assert.match(at(-1), /data-arg="prev"[^>]*disabled|disabled[^>]*data-arg="prev"/);
  assert.match(at(4), /data-arg="next"[^>]*disabled|disabled[^>]*data-arg="next"/);
  assert.ok(!/data-arg="next"[^>]*disabled/.test(at(0)));
  assert.ok(at(1).includes(thisWeek(1).week.slice(8).replace(/^0/, '')), 'shows the other week');
});

test('settings list every calendar with a switch and, when shown, a colour choice', () => {
  const html = render({ state: { settings: true } });
  assert.ok(html.includes('data-action="cal-toggle"'));
  assert.equal((html.match(/data-action="cal-color"/g) || []).length, 2 * CALENDAR_COLORS.length);
  const none = render({ state: { settings: true }, tweak: (cfg, d) => { d.calendars = []; } });
  assert.ok(none.includes('CalDAV'));
});
