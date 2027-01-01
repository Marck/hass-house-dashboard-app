// Runs before first paint and before the modules load. It stays ES5 on
// purpose: if the browser cannot parse the modules, this still runs.
(function () {
  // A tablet has no console, so a script error is shown on screen instead of
  // leaving a blank page. Only the message and the file name are shown.
  function show(text) {
    var el = document.getElementById('fatal');
    if (!el) return;
    document.getElementById('fatal-text').textContent = text;
    el.className = 'fatal is-visible';
    // It lies over the top bar, and a page on a home screen has no button to load it again.
    document.getElementById('fatal-close').onclick = function () { el.className = 'fatal'; };
  }
  function name(url) {
    return String(url || '').split('?')[0].split('/').pop();
  }
  window.addEventListener('error', function (event) {
    var target = event.target;
    // A picture that does not come is not a broken page: a camera's tile says it is off, a person keeps the icon.
    if (target && target.nodeName === 'IMG') return;
    if (target && target !== window && (target.src || target.href)) {
      show('Could not load ' + name(target.src || target.href));
      return;
    }
    // An error with no file is opaque: the browser hides the details because
    // the script is not ours (an extension, a content blocker, the browser's
    // own additions). Every script of the dashboard is same-origin, so its
    // errors always carry a file name. Showing these would put a red bar on a
    // working dashboard that nobody can act on; iOS Safari does this on load.
    if (!event.filename) return;
    show((event.message || 'Script error') + ' (' + name(event.filename) + ':' + event.lineno + ')');
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    show('Unhandled: ' + (reason && reason.message ? reason.message : reason));
  });

  // The night screen was up when this page was loaded again (main.js): it stays dark.
  try {
    if (window.sessionStorage.getItem('hhd.rest') === '1') document.documentElement.className = 'is-night';
  } catch (err) {
    // Without storage the page is light for a moment.
  }

  // Dark must not flash light first: not when it was chosen, and not when the automatic theme was dark the last time.
  try {
    var prefs = JSON.parse(window.localStorage.getItem('hhd.prefs') || '{}') || {};
    var root = document.documentElement;
    if (prefs.mode === 'manual' ? prefs.manual === 'dark' : prefs.drawn === 'dark') {
      root.setAttribute('data-theme', 'dark');
      document.querySelector('meta[name="theme-color"]').setAttribute('content', '#0e1413');
    }
    if (prefs.lang === 'nl' || prefs.lang === 'en') root.setAttribute('lang', prefs.lang);
    if (prefs.type === 'large' || prefs.type === 'largest') root.setAttribute('data-type', prefs.type);
  } catch (err) {
    // Storage is unavailable or corrupt; the defaults in the markup apply.
  }
})();
