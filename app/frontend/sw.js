// Runs in the browser beside the dashboard. When the server is away, opening the dashboard or loading it again shows
// away.html, which waits for the server, and not the browser's own error page: a screen nobody touches would stay on that.
// It keeps three files, with nothing of the house in them, and leaves every other request alone. To take it away later,
// ship a version of this file that unregisters itself: a browser keeps an old one when the file is only removed.
const CACHE = `hhd-away-${new URL(self.location.href).searchParams.get('v')}`; // one per build (main.js)
const PAGE = '/away.html';
const FILES = [PAGE, '/css/away.css', '/js/away.js'];
const WAIT_MS = 15_000;
const NOBODY_HOME = [502, 503, 504]; // the ingress answers, the dashboard behind it does not

const kept = (path) => caches.match(path, { cacheName: CACHE, ignoreSearch: true, ignoreVary: true });

async function open(request) {
  const answer = await Promise.race([
    fetch(request).catch(() => null),
    new Promise((done) => { setTimeout(done, WAIT_MS, null); }),
  ]);
  if (answer && !NOBODY_HOME.includes(answer.status)) return answer;
  return (await kept(PAGE)) || answer || Response.error();
}

self.addEventListener('install', (event) => {
  const fresh = FILES.map((path) => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)))));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { pathname } = new URL(request.url);
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && pathname === '/') event.respondWith(open(request));
  else if (FILES.includes(pathname)) event.respondWith(kept(pathname).then((file) => file || fetch(request)));
});
