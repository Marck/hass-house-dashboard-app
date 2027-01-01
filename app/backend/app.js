// The dashboard backend's request handler: the frontend, /healthz, /api/info,
// /api/me, with OIDC on the sign-in routes and, in live mode, the read-only
// Home Assistant status and registry (/api/ha, /api/ha/registry), and the
// tablets' lock and the commands (step 10, commands.js).
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { NOTICE_CSP, notice } from './notice.js';
import { mondayOf, parseWeek, wasteCalendar } from './calendar.js';
import { readJson } from './auth.js';
import { createCommands } from './commands.js';
import { CAMERA_ID, cameraWidth } from './camera.js';

export const MODES = ['demo', 'live'];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

// The page sets its own Content-Security-Policy in a meta tag. These are the
// parts a meta tag cannot express, plus the usual hardening headers.
// no-cache: always ask whether a file changed, so a reload never brings back an old build.
const HEADERS = {
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // No other site may show a picture or a script from here, not even one on the same domain; and the page needs no sensor.
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
  'Cache-Control': 'no-cache',
};

/** Read the settings from the environment. Throws on anything not allowed. */
export function settings(env) {
  const mode = env.DASHBOARD_MODE || 'demo';
  if (!MODES.includes(mode)) throw new Error(`DASHBOARD_MODE must be one of: ${MODES.join(', ')}`);
  // A demo must not hold a Home Assistant credential, not even an unused one.
  if (mode === 'demo' && Object.keys(env).some((key) => /^(HASS|HOME_ASSISTANT)_/.test(key))) {
    throw new Error('a Home Assistant setting is present; the demo refuses to start with one');
  }
  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a port number');
  // No HOST: Node's default, every interface (IPv6 when the kernel has it).
  const host = env.HOST || undefined;
  // Live data never goes out without sign-in, except to this machine itself.
  if (mode === 'live' && (env.AUTH_MODE || 'none') === 'none' && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('live mode needs AUTH_MODE=oidc or hass, or HOST=127.0.0.1 for local development');
  }
  return { mode, port, host, root: resolve(env.STATIC_DIR || new URL('../frontend', import.meta.url).pathname) };
}

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...extra });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

// A page a browser may land on is styled like the rest of the site.
const page = (res, status, title, body) => send(res, status, TYPES['.html'], notice(title, body, { link: 'toDashboard', href: '/' }),
  { 'Content-Security-Policy': NOTICE_CSP, 'Cache-Control': 'no-store' });

// Live states to the browser as server-sent events (EventSource works in
// Safari 15): "states" with every state first and after a reconnect to Home
// Assistant, then "change" with what changed. A comment line keeps proxies from
// closing a quiet stream. Capped, as every open tab holds one. `allowed()` is
// asked before every write, so a removed device or an ended session stops
// receiving at once instead of keeping an open stream.
const STREAM_MAX = 20;
// Per session or tablet, so one caller cannot take every slot (tabs of one browser share a session).
const STREAM_PER_CALLER = 5;
// A browser that stops reading (asleep, or a dead connection) is let go once this much waits for it: it reconnects.
export const STREAM_BEHIND_MAX = 2_000_000;
const KEEPALIVE_MS = 25_000;
let streams = 0;
const perCaller = new Map(); // caller key -> open streams

function stream(req, res, ha, allowed, view = null, caller = null) {
  const mine = caller ? perCaller.get(caller) || 0 : 0;
  if (streams >= STREAM_MAX || mine >= STREAM_PER_CALLER) return send(res, 503, TYPES['.json'], '{"error":"too many streams"}');
  streams += 1;
  if (caller) perCaller.set(caller, mine + 1);
  res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  let stop = () => {};
  let keepalive = null;
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    streams -= 1;
    if (caller) {
      const left = (perCaller.get(caller) || 1) - 1;
      if (left > 0) perCaller.set(caller, left);
      else perCaller.delete(caller);
    }
    stop();
    clearInterval(keepalive);
  };
  /** False, and the stream ended, once the caller may no longer receive (asked on every change, also one it would not get). */
  const stillAllowed = () => {
    if (!open) return false;
    if (allowed()) return true;
    close();
    res.end();
    return false;
  };
  const out = (text) => {
    if (!stillAllowed()) return;
    // Measured before this write: what is still unsent now is from earlier ones.
    if (res.writableLength > STREAM_BEHIND_MAX) {
      close();
      res.destroy();
      return;
    }
    res.write(text);
  };
  const write = (event, data) => out(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  // A tablet without its household window gets no private states (view.filter);
  // when its window opens or closes it gets every state again, as it may see them now.
  const filter = view ? view.filter : (states) => states;
  const keepId = (id) => Object.hasOwn(filter({ [id]: true }), id);
  const sendAll = () => {
    const all = ha.states();
    const last = all ? null : ha.last();
    if (all) write('states', filter(all));
    else if (last) write('last', { at: last.at, states: filter(last.states) }); // Home Assistant is away: as it was, and since when
  };
  sendAll();
  const stopHa = ha.onChange((change) => {
    if (!stillAllowed()) return;
    if (change.reset) return write('states', filter(change.set));
    const set = filter(change.set || {});
    const remove = (change.remove || []).filter(keepId);
    if (Object.keys(set).length || remove.length) write('change', { set, remove });
  });
  const stopWindow = view && view.onWindow ? view.onWindow(sendAll) : () => {};
  stop = () => { stopHa(); stopWindow(); };
  keepalive = setInterval(() => out(': keepalive\n\n'), KEEPALIVE_MS);
  req.on('close', close);
  res.on('close', close);
}

/** The file a URL path names inside root, or null when it would leave root. */
export function resolvePath(root, urlPath) {
  let path;
  try {
    path = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (path.includes('\0')) return null;
  const file = resolve(join(root, path.endsWith('/') ? `${path}index.html` : path));
  return file === root || file.startsWith(root + sep) ? file : null;
}

// Open without a session: the page that offers sign-in or pairing, the pairing
// page and what they load. None of them holds dashboard data.
export const PUBLIC_PATHS = new Set(['/welcome.html', '/pair.html', '/js/pair.js', '/css/tokens.css', '/css/pair.css', '/icon.png']);

/**
 * `auth` is null (no sign-in: the local demo) or the object from createAuth().
 * With it, everything but /healthz, the sign-in routes and PUBLIC_PATHS needs a
 * person or a paired device.
 */
// The lock and command routes (commands.js): method and path, and what each does with the body.
const COMMAND_ROUTES = {
  'POST /api/command': (c, who, b) => c.run(who, b),
  'POST /api/lock': (c, who, b) => c.lock(who, b),
  'PUT /api/tablet/rights': (c, who, b) => c.rights(who, b.device, b.rights),
  'PUT /api/tablet/rooms': (c, who, b) => c.rooms(who, b.device, b.rooms),
  'PUT /api/tablet/pin': (c, who, b) => c.pin(who, b.device, b.which, b.pin),
  'PUT /api/tablet/lock': (c, who, b) => c.settings(who, b.device, b.lock),
  'POST /api/commands/stop': (c, who) => c.stop(who),
  'POST /api/commands/resume': (c, who) => c.resume(who),
};
const BODY_READ_MAX = 8192; // the command module itself refuses more than 2 KB, with its own answer

// Without sign-in, live data is for this machine only (settings()). A website that points its own name here is refused by that name.
const THIS_MACHINE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

// Browsers keep to https for a year once they saw this over https (sign-in needs https, see auth.js).
const HSTS = 'max-age=31536000';

/** A picture from picture.js, or 404 without one. */
function sendPicture(req, res, image) {
  if (!image) return send(res, 404, TYPES['.json'], '{"error":"no picture"}', { 'Cache-Control': 'no-store' });
  // Revalidated on every use, behind the sign-in check: a removed device stops
  // showing a picture at once instead of keeping a cached copy.
  const cache = { 'Cache-Control': 'private, no-cache', ETag: image.etag };
  if (String(req.headers['if-none-match'] || '').split(',').map((v) => v.trim()).includes(image.etag)) {
    res.writeHead(304, { ...HEADERS, ...cache });
    return res.end();
  }
  return send(res, 200, image.type, image.body, cache);
}

export function createHandler({ mode, root, hsts = false, auth = null, ha = null, energy = null, history = null, costHistory = null, avatars = null, covers = null, cameras = null, calendars = null, configStore = null, commands = null, log = console }) {
  // With sign-in there is always a lock: without a store it lives in memory, with commands off (fail closed).
  if (auth && !commands) commands = createCommands({ ha, enabled: false, log });
  // The frontend names its own build (Settings, About); this says what the server runs.
  const info = JSON.stringify({ mode, auth: auth ? auth.mode : 'none' });
  async function serve(req, res) {
    if (!URL.canParse(req.url, 'http://localhost')) return send(res, 400, 'text/plain; charset=utf-8', 'bad request\n');
    if (mode === 'live' && !auth && !THIS_MACHINE.test(req.headers.host || '')) return send(res, 403, 'text/plain; charset=utf-8', 'only as localhost\n');
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (hsts) res.setHeader('Strict-Transport-Security', HSTS); // kept by every writeHead below, sign-in pages included
    if (pathname === '/healthz' && read) return send(res, 200, 'text/plain; charset=utf-8', 'ok\n');
    // For monitoring: whether Home Assistant's data arrives. Never for a probe, which would restart a server that has nothing wrong.
    if (pathname === '/healthz/data' && read) {
      const [code, text] = !ha || ha.arriving() ? [200, 'ok\n'] : [503, 'no data\n'];
      return send(res, code, 'text/plain; charset=utf-8', text);
    }
    if (auth && await auth.handle(req, res, url)) return;
    const who = auth ? auth.session(req, res) : null;
    if (auth && !who && !(read && PUBLIC_PATHS.has(pathname))) {
      if (pathname.startsWith('/api/') || !read) return send(res, 401, TYPES['.json'], '{"error":"sign in"}');
      res.writeHead(302, { ...HEADERS, 'Cache-Control': 'no-store', Location: '/welcome.html' });
      return res.end();
    }
    if (who && await auth.handleApi(req, res, url, who)) return;
    if (who && configStore && await configStore.handle(req, res, url, who, auth.foreign, commands.privateData(who))) return;
    // Private data (calendar events, people, the network): everyone without sign-in
    // (local development only, see settings()), a person, or a tablet with its household window open.
    const full = !auth || commands.privateData(who);
    const noPrivate = () => send(res, 403, TYPES['.json'], '{"error":"household PIN"}', { 'Cache-Control': 'no-store' });
    const act = who && COMMAND_ROUTES[`${req.method} ${pathname}`];
    if (act) {
      if (auth.foreign(req)) return send(res, 403, TYPES['.json'], '{"error":"forbidden"}');
      const body = await readJson(req, BODY_READ_MAX);
      const out = body === null ? { status: 400, body: { error: 'not JSON' } } : await act(commands, who, typeof body === 'object' ? body : {});
      return send(res, out.status, TYPES['.json'], JSON.stringify(out.body), { 'Cache-Control': 'no-store' });
    }
    if (who && read && pathname === '/api/tablet') {
      const out = commands.view(who);
      return send(res, out.status, TYPES['.json'], JSON.stringify(out.body), { 'Cache-Control': 'no-store' });
    }
    if (!read) return send(res, 405, 'text/plain; charset=utf-8', 'method not allowed\n', { Allow: 'GET, HEAD' });
    if (pathname === '/api/info') return send(res, 200, TYPES['.json'], info);
    if (pathname === '/api/me') {
      const me = who ? { signedIn: true, via: auth.mode, kind: who.kind, name: who.name } : { signedIn: false, via: 'none' };
      return send(res, 200, TYPES['.json'], JSON.stringify(me), { 'Cache-Control': 'no-store' });
    }
    if (ha && pathname === '/api/ha') return send(res, 200, TYPES['.json'], JSON.stringify(ha.status()), { 'Cache-Control': 'no-store' });
    if (ha && pathname === '/api/ha/states') {
      const all = ha.states();
      if (!all) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify(full ? all : commands.filterStates(who, all)), { 'Cache-Control': 'no-store' });
    }
    if (ha && pathname === '/api/ha/stream') {
      // The caller is looked up again on every write: a session that ended or a window that closed counts at once.
      const view = auth ? {
        filter: (states) => commands.filterStates(auth.session(req), states),
        onWindow: who.kind === 'device' ? (fn) => {
          let was = commands.privateData(who);
          return commands.onWindow((id) => {
            if (id !== who.id || commands.privateData(who) === was) return;
            was = !was;
            fn();
          });
        } : null,
      } : null;
      const caller = who ? (who.kind === 'device' ? `d:${who.id}` : `s:${who.key}`) : null;
      return stream(req, res, ha, () => !auth || Boolean(auth.session(req)), view, caller);
    }
    // Calendar names can be people's names: with the events, private data.
    if (ha && !full && ['/api/ha/calendars', '/api/ha/calendar', '/api/ha/network'].includes(pathname)) return noPrivate();
    if (ha && !full && pathname.startsWith('/api/ha/avatar/')) return noPrivate();
    // The household's choice when the backend keeps the configuration; a local backend without sign-in takes the browser's.
    const chosenCalendars = () => {
      const ids = configStore ? ((configStore.get().config || {}).calendar || {}).ids : url.searchParams.getAll('id');
      return Array.isArray(ids) ? ids : [];
    };
    if (ha && pathname === '/api/ha/calendars') {
      const list = ha.calendars(chosenCalendars());
      if (!list) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify({ calendars: list }), { 'Cache-Control': 'no-store' });
    }
    if (ha && calendars && pathname === '/api/ha/calendar') {
      const chosen = chosenCalendars();
      const list = ha.calendars(chosen);
      const monday = parseWeek(url.searchParams.get('week'));
      if (!list) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      if (!monday) return send(res, 400, TYPES['.json'], '{"error":"week"}', { 'Cache-Control': 'no-store' });
      const body = await calendars.week(chosen, monday, new Set(list.map((c) => c.id)));
      return send(res, 200, TYPES['.json'], JSON.stringify(body), { 'Cache-Control': 'no-store' });
    }
    // What is collected this week: of the calendars the only one that is not private, for the evening card of every device.
    if (ha && calendars && pathname === '/api/ha/waste') {
      const list = ha.calendars();
      if (!list) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      const own = url.searchParams.get('id'); // a local backend without sign-in takes the browser's choice, as above
      const id = wasteCalendar(configStore ? ((configStore.get().config || {}).calendar || {}).waste : own === null ? undefined : own || null, list);
      const found = id ? await calendars.week([id], mondayOf(new Date()), new Set([id])) : { events: [], unavailable: [] };
      if (found.unavailable.length) return send(res, 502, TYPES['.json'], '{"error":"no answer"}', { 'Cache-Control': 'no-store' });
      const days = found.events.filter((ev) => ev.allDay && !ev.private && ev.title).map((ev) => ({ date: ev.start, title: ev.title }));
      return send(res, 200, TYPES['.json'], JSON.stringify({ days }), { 'Cache-Control': 'no-store' });
    }
    // The hours and days ahead: no more private than the temperature outside.
    if (ha && pathname === '/api/ha/forecast') {
      const forecast = ha.forecast();
      if (!forecast) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify(forecast), { 'Cache-Control': 'no-store' });
    }
    // A day of the air in a room (history.js), for the sensors this caller sees already.
    if (ha && history && pathname === '/api/ha/history') {
      const all = ha.states();
      const answer = all && await history.read(url.searchParams.getAll('id').slice(0, 20), full ? all : commands.filterStates(who, all), full);
      if (!answer) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify(answer), { 'Cache-Control': 'no-store' });
    }
    // The helpers to choose from in the household's settings, which only a person can change.
    if (ha && pathname === '/api/ha/helpers') {
      if (who && who.kind !== 'person') return noPrivate();
      const helpers = ha.helpers();
      if (!helpers) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify({ helpers }), { 'Cache-Control': 'no-store' });
    }
    // A camera image: private unless a person made this camera visible to guests.
    if (ha && pathname.startsWith('/api/ha/camera/')) {
      const id = pathname.slice('/api/ha/camera/'.length);
      // A guest's guess gets the same answer whether the camera exists or not.
      if (!full && commands.isPrivate(id)) return noPrivate();
      const known = CAMERA_ID.test(id) && (ha.registry() || { entities: [] }).entities.some((e) => e.id === id && !e.hidden);
      if (!known) return send(res, 404, TYPES['.json'], '{"error":"no camera"}', { 'Cache-Control': 'no-store' });
      const image = cameras ? await cameras.get(id, cameraWidth(url.searchParams.get('w'))) : null;
      if (image && image.off) return send(res, 503, TYPES['.json'], '{"error":"camera off"}', { 'Cache-Control': 'no-store' });
      if (!image) return send(res, 502, TYPES['.json'], '{"error":"no image"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, image.type, image.body, { 'Cache-Control': 'no-store' });
    }
    if (ha && avatars && pathname.startsWith('/api/ha/avatar/')) {
      const path = ha.personPicture(pathname.slice('/api/ha/avatar/'.length));
      return sendPicture(req, res, path ? await avatars.get(path) : null);
    }
    // The cover of what a speaker plays: for everyone who gets that speaker's state, which has the title.
    if (ha && covers && pathname.startsWith('/api/ha/cover/')) {
      const id = pathname.slice('/api/ha/cover/'.length);
      return sendPicture(req, res, full || !commands.isPrivate(id) ? await covers.get(id) : null);
    }
    if (ha && pathname === '/api/ha/network') {
      const network = ha.network();
      if (!network) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify(network), { 'Cache-Control': 'no-store' });
    }
    if (ha && pathname === '/api/ha/registry') {
      const registry = full ? ha.registry() : ha.guestRegistry(commands.exempt());
      if (!registry) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify(registry), { 'Cache-Control': 'no-store' });
    }
    if (energy && pathname === '/api/ha/energy') {
      const snap = energy.snapshot();
      if (!snap) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      return send(res, 200, TYPES['.json'], JSON.stringify(snap), { 'Cache-Control': 'no-store' });
    }
    // What the days and months before cost, for the costs card (cost-history.js). A caller gets those of the entities it
    // gets the state of.
    if (energy && costHistory && pathname === '/api/ha/costs') {
      const span = url.searchParams.get('span');
      if (!['day', 'month', 'year'].includes(span)) return send(res, 400, TYPES['.json'], '{"error":"span"}', { 'Cache-Control': 'no-store' });
      const body = await costHistory.read(span);
      if (!body) return send(res, 503, TYPES['.json'], '{"error":"not loaded"}', { 'Cache-Control': 'no-store' });
      const mine = (part) => (full ? part : Object.fromEntries(Object.entries(part).filter(([id]) => !commands.isPrivate(id))));
      return send(res, 200, TYPES['.json'], JSON.stringify({ span, ...Object.fromEntries(Object.entries(body).map(([name, part]) => [name, mine(part)])) }), { 'Cache-Control': 'no-store' });
    }
    if (pathname.startsWith('/api/')) return send(res, 404, TYPES['.json'], '{"error":"not found"}');

    const file = resolvePath(root, pathname);
    const found = file && await stat(file).catch(() => null);
    if (!found || !found.isFile()) return page(res, 404, 'notFoundTitle', 'notFoundBody');
    res.writeHead(200, {
      ...HEADERS,
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Content-Length': found.size,
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  // One failing request (a full disk, a bug) answers 500 instead of taking the
  // process down. Only the error's name is logged: messages can carry values.
  return function handle(req, res) {
    return serve(req, res).catch((error) => {
      log.error(`request failed (${error.code || error.name})`);
      if (res.headersSent) return res.destroy();
      if (req.url.startsWith('/api/')) return send(res, 500, TYPES['.json'], '{"error":"error"}');
      return page(res, 500, 'errorTitle', 'errorBody');
    });
  };
}
