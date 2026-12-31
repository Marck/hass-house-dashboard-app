import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCalendars, isPrivate, mondayOf, parseWeek, shapeEvent, CALENDAR_MAX, CACHE_MS, RETRY_MS } from '../../app/backend/calendar.js';
import { createHandler } from '../../app/backend/app.js';

const TOKEN = 'test-token-not-real';
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const NOW = new Date(2026, 11, 9, 12); // a Wednesday
const MONDAY = new Date(2026, 11, 7);

// Synthetic events as Home Assistant's REST calendar API returns them.
const EVENTS = [
  { start: { dateTime: '2026-12-07T09:00:00+01:00' }, end: { dateTime: '2026-12-07T10:00:00+01:00' }, summary: 'Dentist', description: 'secret-note', location: 'secret-place', uid: 'u1' },
  { start: { dateTime: '2026-12-08T18:00:00+01:00' }, end: { dateTime: '2026-12-08T19:00:00+01:00' }, summary: '🔒 Hidden plan', description: 'secret-note' },
  { start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, summary: 'Day off' },
  { start: { dateTime: 'not a date' }, end: { dateTime: '2026-12-08T19:00:00+01:00' }, summary: 'Broken' },
];

test('a title starting with a lock is private', () => {
  assert.ok(isPrivate('🔒 Plan'));
  assert.ok(isPrivate('  🔒Plan'));
  assert.ok(!isPrivate('Plan 🔒'));
  assert.ok(!isPrivate(''));
  assert.ok(!isPrivate(null));
});

test('the week asked for: a real Monday, from one week back to four ahead', () => {
  assert.equal(ymd(mondayOf(NOW)), '2026-12-07');
  assert.equal(ymd(parseWeek('2026-12-07', NOW)), '2026-12-07');
  assert.equal(ymd(parseWeek('2026-11-30', NOW)), '2026-11-30');
  assert.equal(ymd(parseWeek('2027-01-04', NOW)), '2027-01-04');
  const mondayLate = new Date(2026, 11, 7, 1); // just into a Monday: a browser up to 14 hours behind still counts the week before
  assert.ok(parseWeek('2026-11-23', mondayLate), 'two weeks back for the server is one week back for that browser');
  for (const bad of ['2026-11-23', '2027-01-11', '2026-12-08', '2026-02-30', '2026-12-7', '', null, '2026-12-07T00:00', '../x']) {
    assert.equal(parseWeek(bad, NOW), null, String(bad));
  }
});

test('an event keeps its calendar, times and title only; a private one loses its title', () => {
  const [plain, priv, allDay, broken] = EVENTS.map((e) => shapeEvent('calendar.a', e));
  assert.deepEqual(Object.keys(plain).sort(), ['allDay', 'cal', 'end', 'private', 'start', 'title']);
  assert.deepEqual(plain, { cal: 'calendar.a', start: '2026-12-07T09:00:00+01:00', end: '2026-12-07T10:00:00+01:00', allDay: false, private: false, title: 'Dentist' });
  assert.equal(priv.private, true);
  assert.equal(priv.title, null);
  assert.equal(allDay.allDay, true);
  assert.equal(broken, null);
  assert.equal(shapeEvent('calendar.a', { start: '2026-12-07', end: '2026-12-08', summary: 'x'.repeat(500) }).title.length, 200);
});

function fakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return handler(url, opts);
  };
  return { calls, fetchImpl };
}
const ok = (body) => Response.json(body);

test('reads only known calendar ids, with a GET and the token, never following a redirect', async () => {
  const { calls, fetchImpl } = fakeFetch(() => ok(EVENTS));
  const cals = createCalendars({ base: 'http://ha.example/', token: () => TOKEN, fetchImpl, now: () => NOW });
  const known = new Set(['calendar.a', 'calendar.b']);
  const out = await cals.week(['calendar.a', 'calendar.unknown', 'calendar.a', '../calendar.b', 'light.x'], MONDAY, known);
  assert.equal(calls.length, 1, 'one request: duplicates, unknown and malformed ids are never fetched');
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/api/calendars/calendar.a');
  const start = new Date(url.searchParams.get('start')).getTime();
  const end = new Date(url.searchParams.get('end')).getTime();
  assert.ok(start <= MONDAY.getTime() - 14 * 3600e3 && end >= new Date(2026, 11, 14).getTime() + 14 * 3600e3, 'the week, wide enough for any time zone');
  assert.ok(end - start <= 9 * 24 * 3600e3, 'and not much more');
  assert.equal(calls[0].opts.method, undefined, 'a GET');
  assert.equal(calls[0].opts.redirect, 'error');
  assert.equal(calls[0].opts.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(out.week, '2026-12-07');
  assert.equal(out.events.length, 3);
  assert.deepEqual(out.unavailable, []);
  const text = JSON.stringify(out);
  for (const leak of ['Hidden plan', 'secret-note', 'secret-place', 'u1', TOKEN]) assert.ok(!text.includes(leak), leak);
});

test('a calendar that fails is reported unavailable and asked again after a minute; a good answer is kept four', async () => {
  let fail = true;
  let clock = NOW.getTime();
  const { calls, fetchImpl } = fakeFetch((url) => (url.includes('calendar.b') && fail ? Response.json({}, { status: 500 }) : ok(EVENTS.slice(0, 1))));
  const cals = createCalendars({ base: 'http://ha.example', token: () => TOKEN, fetchImpl, now: () => new Date(clock) });
  const known = new Set(['calendar.a', 'calendar.b']);
  const first = await cals.week(['calendar.a', 'calendar.b'], MONDAY, known);
  assert.deepEqual(first.unavailable, ['calendar.b']);
  assert.equal(first.events.length, 1);
  fail = false;
  await cals.week(['calendar.a', 'calendar.b'], MONDAY, known);
  assert.equal(calls.length, 2, 'both cached, the failure too');
  clock += RETRY_MS;
  const retried = await cals.week(['calendar.a', 'calendar.b'], MONDAY, known);
  assert.equal(calls.length, 3, 'b asked again after a minute, a still cached');
  assert.deepEqual(retried.unavailable, []);
  clock = NOW.getTime() + CACHE_MS - 1;
  await cals.week(['calendar.a'], MONDAY, known);
  assert.equal(calls.length, 3, 'a kept just under four minutes');
  clock = NOW.getTime() + CACHE_MS;
  await cals.week(['calendar.a'], MONDAY, known);
  assert.equal(calls.length, 4, 'expired after four minutes');
  assert.ok(CACHE_MS + 60_000 <= 5 * 60_000, 'with the browser checking each minute, a change shows within five minutes');
  const thrown = createCalendars({ base: 'http://ha.example', token: () => TOKEN, fetchImpl: async () => { throw new Error('down'); }, now: () => NOW });
  assert.deepEqual((await thrown.week(['calendar.a'], MONDAY, known)).unavailable, ['calendar.a']);
});

test(`at most ${CALENDAR_MAX} calendars are read per request`, async () => {
  const { calls, fetchImpl } = fakeFetch(() => ok([]));
  const ids = Array.from({ length: CALENDAR_MAX + 5 }, (_, i) => `calendar.c${i}`);
  await createCalendars({ base: 'http://ha.example', token: () => TOKEN, fetchImpl, now: () => NOW }).week(ids, MONDAY, new Set(ids));
  assert.equal(calls.length, CALENDAR_MAX);
});

// A small HTTP stand-in for Home Assistant's REST API, to check the real fetch.
async function startRest(route) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    route(req, res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { seen, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

test('against a real HTTP server: a redirect is refused, not followed', async () => {
  const rest = await startRest((req, res) => {
    if (req.url.startsWith('/api/calendars/calendar.a')) {
      res.writeHead(302, { Location: '/elsewhere' });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('[]');
  });
  try {
    const cals = createCalendars({ base: rest.base, token: () => TOKEN, now: () => NOW });
    const out = await cals.week(['calendar.a'], MONDAY, new Set(['calendar.a']));
    assert.deepEqual(out.unavailable, ['calendar.a']);
    assert.deepEqual(rest.seen.map((r) => r.url.split('?')[0]), ['/api/calendars/calendar.a'], 'the redirect target was never asked');
    assert.equal(rest.seen[0].method, 'GET');
  } finally {
    await rest.close();
  }
});

test('the endpoint: the household choice only, a bounded week, and no private title', async () => {
  const rest = await startRest((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(EVENTS));
  });
  const dir = mkdtempSync(join(tmpdir(), 'cal-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const ha = { status: () => ({ state: 'connected' }), calendars: () => [{ id: 'calendar.a', name: 'A' }, { id: 'calendar.b', name: 'B' }] };
  let saved = { calendar: { ids: ['calendar.a'] } };
  const configStore = { get: () => ({ revision: 1, config: saved }), handle: async () => false };
  const calendars = createCalendars({ base: rest.base, token: () => TOKEN });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha, calendars, configStore, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path) => new Promise((done) => {
    request({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => done({ status: res.statusCode, body }));
    }).end();
  });
  try {
    const list = await get('/api/ha/calendars');
    assert.equal(list.status, 200);
    assert.deepEqual(JSON.parse(list.body), { calendars: [{ id: 'calendar.a', name: 'A' }, { id: 'calendar.b', name: 'B' }] });
    const week = ymd(mondayOf(new Date()));
    const res = await get(`/api/ha/calendar?week=${week}&id=calendar.b`);
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body);
    assert.ok(body.events.every((e) => e.cal === 'calendar.a'), 'a browser cannot add a calendar the household did not choose');
    assert.deepEqual(rest.seen.map((r) => r.url.split('?')[0]), ['/api/calendars/calendar.a']);
    assert.ok(rest.seen.every((r) => r.method === 'GET' && r.auth === `Bearer ${TOKEN}`));
    for (const leak of ['Hidden plan', 'secret-note', 'secret-place', TOKEN]) assert.ok(!res.body.includes(leak), leak);
    assert.equal(body.events.filter((e) => e.private).length, 1);
    assert.equal((await get('/api/ha/calendar?week=2020-01-06')).status, 400, 'a week out of range');
    assert.equal((await get('/api/ha/calendar')).status, 400);
    saved = null;
    assert.deepEqual(JSON.parse((await get(`/api/ha/calendar?week=${week}&id=calendar.b`)).body).events, [], 'nothing saved, nothing read');
  } finally {
    server.close();
    await rest.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('what is collected: from the waste calendar alone, for every device, only the day and the name', async () => {
  const today = ymd(new Date());
  const rest = await startRest((req, res) => {
    if (req.url.includes('calendar.waste_town')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([
        { start: { date: today }, end: { date: today }, summary: 'Paper', description: 'secret-note' },
        { start: { date: today }, end: { date: today }, summary: '\u{1F512} Hidden plan' },
        { start: { dateTime: `${today}T10:00:00+01:00` }, end: { dateTime: `${today}T11:00:00+01:00` }, summary: 'With a time' },
      ]));
    }
    res.writeHead(500);
    return res.end();
  });
  const dir = mkdtempSync(join(tmpdir(), 'waste-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  const ha = { status: () => ({ state: 'connected' }), calendars: () => [{ id: 'calendar.family', name: 'F' }, { id: 'calendar.waste_town', name: 'W' }] };
  let saved = { calendar: { ids: ['calendar.family'] } };
  const configStore = { get: () => ({ revision: 1, config: saved }), handle: async () => false };
  const calendars = createCalendars({ base: rest.base, token: () => TOKEN });
  const server = createServer(createHandler({ mode: 'live', root: dir, ha, calendars, configStore, log: { info() {}, warn() {}, error() {} } }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = async (path) => { const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`); return { status: res.status, body: await res.json() }; };
  try {
    assert.deepEqual(await get('/api/ha/waste'), { status: 200, body: { days: [{ date: today, title: 'Paper' }] } });
    assert.deepEqual((await get('/api/ha/waste?id=calendar.family')).body.days.length, 1, 'the household decides, not the address');
    assert.ok(rest.seen.every((r) => r.url.startsWith('/api/calendars/calendar.waste_town')));
    const asked = rest.seen.length;
    saved = { calendar: { ids: [], waste: null } };
    assert.deepEqual(await get('/api/ha/waste'), { status: 200, body: { days: [] } }, 'switched off');
    assert.equal(rest.seen.length, asked, 'nothing is asked for it');
    saved = { calendar: { ids: [], waste: 'calendar.family' } };
    assert.equal((await get('/api/ha/waste')).status, 502, 'a calendar that does not answer is asked again, not shown as empty');
  } finally {
    server.close();
    await rest.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('devices asking at once share one query', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { calls, fetchImpl } = fakeFetch(() => gate.then(() => ok(EVENTS.slice(0, 1))));
  const cals = createCalendars({ base: 'http://ha.example', token: () => TOKEN, fetchImpl, now: () => NOW });
  const known = new Set(['calendar.a']);
  const both = Promise.all([cals.week(['calendar.a'], MONDAY, known), cals.week(['calendar.a'], MONDAY, known)]);
  release();
  const [one, two] = await both;
  assert.equal(calls.length, 1);
  assert.equal(one.events.length, 1);
  assert.equal(two.events.length, 1);
});
